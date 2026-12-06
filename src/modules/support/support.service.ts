import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';

import {
  buildPaginationMeta,
} from '../../common/dto/pagination-query.dto';
import { UserService } from '../users/user.service';
import {
  OPEN_SUPPORT_STATUSES,
  SupportConversationStatus,
} from './domain/enums/support-conversation-status.enum';
import { SupportEscalatedTo } from './domain/enums/support-escalated-to.enum';
import { SupportMessageAuthorType } from './domain/enums/support-message-author-type.enum';
import { SupportOpsStatus } from './domain/enums/support-ops-status.enum';
import {
  AdminCreateSupportMessageDto,
  AdminSupportConversationListDto,
  AdminSupportConversationListItemDto,
  AdminSupportMessageDto,
  AdminSupportMessageListDto,
  CreateSupportConversationDto,
  CreateSupportMessageDto,
  EscalateSupportDto,
  SearchAdminSupportConversationsDto,
  SearchSupportMessagesDto,
  SupportConversationDto,
  SupportConversationListDto,
  SupportMessageDto,
  SupportMessageListDto,
} from './dto/support-conversation.dto';
import { SupportDomainException } from './exceptions/support.exceptions';
import { SupportConversationEntity } from './infrastructure/entities/support-conversation.entity';
import { SupportMessageEntity } from './infrastructure/entities/support-message.entity';

const CS_DISPLAY_NAME = 'Brit 고객센터';

@Injectable()
export class SupportService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(SupportConversationEntity)
    private readonly conversationRepository: Repository<SupportConversationEntity>,
    @InjectRepository(SupportMessageEntity)
    private readonly messageRepository: Repository<SupportMessageEntity>,
    private readonly userService: UserService,
  ) {}

  async openOrResumeConversation(
    userId: string,
    dto: CreateSupportConversationDto,
  ): Promise<SupportConversationDto> {
    const existing = await this.conversationRepository.findOne({
      where: {
        userId,
        status: In(OPEN_SUPPORT_STATUSES),
      },
      order: { lastMessageAt: 'DESC' },
    });

    if (existing) {
      let dirty = false;
      if (dto.topic != null && dto.topic !== existing.topic) {
        existing.topic = dto.topic;
        dirty = true;
      }
      if (dto.leafId != null && dto.leafId !== existing.leafId) {
        existing.leafId = dto.leafId;
        dirty = true;
      }
      if (dto.tradeId != null && dto.tradeId !== existing.tradeId) {
        existing.tradeId = dto.tradeId;
        dirty = true;
      }
      if (dto.source != null && dto.source !== existing.source) {
        existing.source = dto.source;
        dirty = true;
      }
      if (dirty) {
        await this.conversationRepository.save(existing);
      }
      return this.toConversationDto(existing);
    }

    const now = new Date();
    const created = this.conversationRepository.create({
      userId,
      status: SupportConversationStatus.OPEN,
      opsStatus: SupportOpsStatus.QUEUED,
      topic: dto.topic ?? null,
      leafId: dto.leafId ?? null,
      tradeId: dto.tradeId ?? null,
      source: dto.source ?? null,
      assigneeAdminId: null,
      escalatedDisputeId: null,
      escalatedTo: null,
      lastMessageAt: now,
      assignedAt: null,
      closedAt: null,
    });
    const saved = await this.conversationRepository.save(created);
    return this.toConversationDto(saved);
  }

  async listMyConversations(
    userId: string,
    query: SearchSupportMessagesDto,
  ): Promise<SupportConversationListDto> {
    const page = query.page ?? 1;
    const size = query.size ?? 20;
    const [rows, totalItems] = await this.conversationRepository.findAndCount({
      where: { userId },
      order: { lastMessageAt: 'DESC' },
      skip: (page - 1) * size,
      take: size,
    });
    return {
      items: rows.map((row) => this.toConversationDto(row)),
      pagination: buildPaginationMeta(page, size, totalItems),
    };
  }

  async getMyConversation(
    userId: string,
    conversationId: string,
  ): Promise<SupportConversationDto> {
    const conversation = await this.requireOwnedConversation(
      userId,
      conversationId,
    );
    return this.toConversationDto(conversation);
  }

  async listMyMessages(
    userId: string,
    conversationId: string,
    query: SearchSupportMessagesDto,
  ): Promise<SupportMessageListDto> {
    await this.requireOwnedConversation(userId, conversationId);
    const page = query.page ?? 1;
    const size = query.size ?? 20;
    const [rows, totalItems] = await this.messageRepository.findAndCount({
      where: { conversationId, isInternal: false },
      order: { createdAt: 'ASC', id: 'ASC' },
      skip: (page - 1) * size,
      take: size,
    });
    return {
      items: rows.map((row) => this.toPartyMessage(row, userId)),
      pagination: buildPaginationMeta(page, size, totalItems),
    };
  }

  async postMyMessage(
    userId: string,
    conversationId: string,
    dto: CreateSupportMessageDto,
  ): Promise<SupportMessageDto> {
    const body = dto.body.trim();
    let saved!: SupportMessageEntity;
    await this.dataSource.transaction(async (manager) => {
      const conversation = await this.lockConversation(manager, conversationId);
      if (conversation.userId !== userId) {
        throw SupportDomainException.accessDenied();
      }
      this.assertWritable(conversation);
      if (conversation.status === SupportConversationStatus.WAITING_USER) {
        conversation.status = conversation.assigneeAdminId
          ? SupportConversationStatus.ASSIGNED
          : SupportConversationStatus.OPEN;
        if (conversation.opsStatus === SupportOpsStatus.WAITING_EXTERNAL) {
          conversation.opsStatus = conversation.assigneeAdminId
            ? SupportOpsStatus.IN_PROGRESS
            : SupportOpsStatus.QUEUED;
        }
      }
      saved = await this.insertMessage(manager, {
        conversationId: conversation.id,
        authorType: SupportMessageAuthorType.USER,
        authorId: userId,
        body,
        isInternal: false,
      });
      conversation.lastMessageAt = saved.createdAt;
      await manager.getRepository(SupportConversationEntity).save(conversation);
    });
    return this.toPartyMessage(saved, userId);
  }

  async listAdminConversations(
    query: SearchAdminSupportConversationsDto,
    actorUserId: string,
  ): Promise<AdminSupportConversationListDto> {
    const page = query.page ?? 1;
    const size = query.size ?? 20;
    const qb = this.conversationRepository
      .createQueryBuilder('c')
      .orderBy('c.last_message_at', 'DESC')
      .skip((page - 1) * size)
      .take(size);

    if (query.status) {
      qb.andWhere('c.status = :status', { status: query.status });
    } else {
      qb.andWhere('c.status != :closed', {
        closed: SupportConversationStatus.CLOSED,
      });
    }
    if (query.topic) {
      qb.andWhere('c.topic = :topic', { topic: query.topic });
    }
    if (query.unassigned === true) {
      qb.andWhere('c.assignee_admin_id IS NULL');
    } else if (query.assignee === 'me') {
      qb.andWhere('c.assignee_admin_id = :assignee', {
        assignee: actorUserId,
      });
    } else if (query.assignee) {
      qb.andWhere('c.assignee_admin_id = :assignee', {
        assignee: query.assignee,
      });
    }
    if (query.hasTrade === true) {
      qb.andWhere('c.trade_id IS NOT NULL');
    }

    const [rows, totalItems] = await qb.getManyAndCount();
    const userIds = [...new Set(rows.map((r) => r.userId))];
    const profiles = await Promise.all(
      userIds.map(async (id) => {
        const login = await this.userService.findById(id);
        const nickname = await this.userService.getNicknameByUserId(id);
        return { id, loginId: login?.loginId ?? null, nickname };
      }),
    );
    const byId = new Map(profiles.map((p) => [p.id, p]));

    return {
      items: rows.map((row) => {
        const profile = byId.get(row.userId);
        return {
          ...this.toConversationDto(row),
          userLoginId: profile?.loginId ?? null,
          userNickname: profile?.nickname ?? null,
        } satisfies AdminSupportConversationListItemDto;
      }),
      pagination: buildPaginationMeta(page, size, totalItems),
    };
  }

  async getAdminConversation(
    conversationId: string,
  ): Promise<AdminSupportConversationListItemDto> {
    const conversation = await this.requireConversation(conversationId);
    const nickname = await this.userService.getNicknameByUserId(
      conversation.userId,
    );
    const user = await this.userService.findById(conversation.userId);
    return {
      ...this.toConversationDto(conversation),
      userLoginId: user?.loginId ?? null,
      userNickname: nickname,
    };
  }

  async listAdminMessages(
    conversationId: string,
    query: SearchSupportMessagesDto,
  ): Promise<AdminSupportMessageListDto> {
    await this.requireConversation(conversationId);
    const page = query.page ?? 1;
    const size = query.size ?? 20;
    const [rows, totalItems] = await this.messageRepository.findAndCount({
      where: { conversationId },
      order: { createdAt: 'ASC', id: 'ASC' },
      skip: (page - 1) * size,
      take: size,
    });
    return {
      items: rows.map((row) => this.toAdminMessage(row)),
      pagination: buildPaginationMeta(page, size, totalItems),
    };
  }

  async postAdminMessage(
    adminUserId: string,
    conversationId: string,
    dto: AdminCreateSupportMessageDto,
  ): Promise<AdminSupportMessageDto> {
    const isInternal = dto.isInternal === true;
    const body = dto.body.trim();
    let saved!: SupportMessageEntity;
    await this.dataSource.transaction(async (manager) => {
      const conversation = await this.lockConversation(manager, conversationId);
      this.assertWritable(conversation);
      if (!isInternal && conversation.assigneeAdminId == null) {
        throw SupportDomainException.notAssigned();
      }
      if (!isInternal) {
        conversation.status = SupportConversationStatus.WAITING_USER;
        if (conversation.opsStatus === SupportOpsStatus.IN_PROGRESS) {
          conversation.opsStatus = SupportOpsStatus.WAITING_EXTERNAL;
        }
      }
      saved = await this.insertMessage(manager, {
        conversationId: conversation.id,
        authorType: SupportMessageAuthorType.ADMIN,
        authorId: adminUserId,
        body,
        isInternal,
      });
      if (!isInternal) {
        conversation.lastMessageAt = saved.createdAt;
      } else {
        conversation.lastMessageAt = conversation.lastMessageAt ?? saved.createdAt;
      }
      await manager.getRepository(SupportConversationEntity).save(conversation);
    });
    return this.toAdminMessage(saved);
  }

  async assign(
    actorUserId: string,
    conversationId: string,
    assigneeUserId: string,
  ): Promise<AdminSupportConversationListItemDto> {
    await this.dataSource.transaction(async (manager) => {
      const conversation = await this.lockConversation(manager, conversationId);
      this.assertWritable(conversation);
      if (conversation.assigneeAdminId != null) {
        throw SupportDomainException.alreadyAssigned();
      }
      await this.applyAssignment(manager, conversation, assigneeUserId);
      const system = await this.insertMessage(manager, {
        conversationId: conversation.id,
        authorType: SupportMessageAuthorType.SYSTEM,
        authorId: null,
        body: '상담원이 합류했어요.',
        isInternal: false,
      });
      conversation.lastMessageAt = system.createdAt;
      await manager.getRepository(SupportConversationEntity).save(conversation);
    });
    void actorUserId;
    return this.getAdminConversation(conversationId);
  }

  async takeover(
    actorUserId: string,
    conversationId: string,
  ): Promise<AdminSupportConversationListItemDto> {
    await this.dataSource.transaction(async (manager) => {
      const conversation = await this.lockConversation(manager, conversationId);
      this.assertWritable(conversation);
      if (conversation.assigneeAdminId === actorUserId) {
        return;
      }
      await this.applyAssignment(manager, conversation, actorUserId);
      const system = await this.insertMessage(manager, {
        conversationId: conversation.id,
        authorType: SupportMessageAuthorType.SYSTEM,
        authorId: null,
        body: '상담원이 인계받아 합류했어요.',
        isInternal: false,
      });
      conversation.lastMessageAt = system.createdAt;
      await manager.getRepository(SupportConversationEntity).save(conversation);
    });
    return this.getAdminConversation(conversationId);
  }

  async hold(
    conversationId: string,
  ): Promise<AdminSupportConversationListItemDto> {
    await this.dataSource.transaction(async (manager) => {
      const conversation = await this.lockConversation(manager, conversationId);
      this.assertWritable(conversation);
      conversation.opsStatus = SupportOpsStatus.ON_HOLD;
      await manager.getRepository(SupportConversationEntity).save(conversation);
    });
    return this.getAdminConversation(conversationId);
  }

  async close(
    conversationId: string,
  ): Promise<AdminSupportConversationListItemDto> {
    await this.dataSource.transaction(async (manager) => {
      const conversation = await this.lockConversation(manager, conversationId);
      if (conversation.status === SupportConversationStatus.CLOSED) {
        return;
      }
      conversation.status = SupportConversationStatus.CLOSED;
      conversation.opsStatus = SupportOpsStatus.DONE;
      conversation.closedAt = new Date();
      const system = await this.insertMessage(manager, {
        conversationId: conversation.id,
        authorType: SupportMessageAuthorType.SYSTEM,
        authorId: null,
        body: '상담이 종료되었어요.',
        isInternal: false,
      });
      conversation.lastMessageAt = system.createdAt;
      await manager.getRepository(SupportConversationEntity).save(conversation);
    });
    return this.getAdminConversation(conversationId);
  }

  async escalate(
    conversationId: string,
    dto: EscalateSupportDto,
  ): Promise<AdminSupportConversationListItemDto> {
    if (
      dto.target === SupportEscalatedTo.DISPUTE &&
      dto.disputeId == null
    ) {
      throw SupportDomainException.escalateDisputeRequired();
    }
    await this.dataSource.transaction(async (manager) => {
      const conversation = await this.lockConversation(manager, conversationId);
      this.assertWritable(conversation);
      conversation.status = SupportConversationStatus.ESCALATED;
      conversation.opsStatus = SupportOpsStatus.WAITING_EXTERNAL;
      conversation.escalatedTo = dto.target;
      conversation.escalatedDisputeId =
        dto.target === SupportEscalatedTo.DISPUTE
          ? (dto.disputeId ?? null)
          : conversation.escalatedDisputeId;
      const system = await this.insertMessage(manager, {
        conversationId: conversation.id,
        authorType: SupportMessageAuthorType.SYSTEM,
        authorId: null,
        body: `관련 업무로 연결했어요 (${dto.target}).`,
        isInternal: false,
      });
      conversation.lastMessageAt = system.createdAt;
      await manager.getRepository(SupportConversationEntity).save(conversation);
    });
    return this.getAdminConversation(conversationId);
  }

  private async applyAssignment(
    manager: EntityManager,
    conversation: SupportConversationEntity,
    assigneeUserId: string,
  ): Promise<void> {
    conversation.assigneeAdminId = assigneeUserId;
    conversation.assignedAt = new Date();
    conversation.status = SupportConversationStatus.ASSIGNED;
    conversation.opsStatus = SupportOpsStatus.IN_PROGRESS;
    await manager.getRepository(SupportConversationEntity).save(conversation);
  }

  private async insertMessage(
    manager: EntityManager,
    input: {
      conversationId: string;
      authorType: SupportMessageAuthorType;
      authorId: string | null;
      body: string;
      isInternal: boolean;
    },
  ): Promise<SupportMessageEntity> {
    const repo = manager.getRepository(SupportMessageEntity);
    const row = repo.create({
      conversationId: input.conversationId,
      authorType: input.authorType,
      authorId: input.authorId,
      body: input.body,
      isInternal: input.isInternal,
    });
    return repo.save(row);
  }

  private async lockConversation(
    manager: EntityManager,
    conversationId: string,
  ): Promise<SupportConversationEntity> {
    const conversation = await manager
      .getRepository(SupportConversationEntity)
      .createQueryBuilder('c')
      .setLock('pessimistic_write')
      .where('c.id = :id', { id: conversationId })
      .getOne();
    if (!conversation) {
      throw SupportDomainException.conversationNotFound();
    }
    return conversation;
  }

  private async requireConversation(
    conversationId: string,
  ): Promise<SupportConversationEntity> {
    const conversation = await this.conversationRepository.findOne({
      where: { id: conversationId },
    });
    if (!conversation) {
      throw SupportDomainException.conversationNotFound();
    }
    return conversation;
  }

  private async requireOwnedConversation(
    userId: string,
    conversationId: string,
  ): Promise<SupportConversationEntity> {
    const conversation = await this.requireConversation(conversationId);
    if (conversation.userId !== userId) {
      throw SupportDomainException.accessDenied();
    }
    return conversation;
  }

  private assertWritable(conversation: SupportConversationEntity): void {
    if (conversation.status === SupportConversationStatus.CLOSED) {
      throw SupportDomainException.conversationClosed();
    }
  }

  private toConversationDto(
    row: SupportConversationEntity,
  ): SupportConversationDto {
    return {
      id: row.id,
      userId: row.userId,
      status: row.status,
      opsStatus: row.opsStatus,
      topic: row.topic,
      leafId: row.leafId,
      tradeId: row.tradeId,
      source: row.source,
      assigneeAdminId: row.assigneeAdminId,
      escalatedDisputeId: row.escalatedDisputeId,
      escalatedTo: row.escalatedTo,
      canChat: row.status !== SupportConversationStatus.CLOSED,
      lastMessageAt: row.lastMessageAt,
      createdAt: row.createdAt,
      closedAt: row.closedAt,
    };
  }

  private toPartyMessage(
    row: SupportMessageEntity,
    viewerUserId: string,
  ): SupportMessageDto {
    const isMine =
      row.authorType === SupportMessageAuthorType.USER &&
      row.authorId === viewerUserId;
    let displayName = CS_DISPLAY_NAME;
    if (row.authorType === SupportMessageAuthorType.USER) {
      displayName = '나';
    } else if (row.authorType === SupportMessageAuthorType.SYSTEM) {
      displayName = '안내';
    }
    return {
      id: row.id,
      authorType: row.authorType,
      displayName,
      isMine,
      body: row.body,
      createdAt: row.createdAt,
    };
  }

  private toAdminMessage(row: SupportMessageEntity): AdminSupportMessageDto {
    return {
      id: row.id,
      authorType: row.authorType,
      authorId: row.authorId,
      isInternal: row.isInternal,
      body: row.body,
      createdAt: row.createdAt,
    };
  }
}
