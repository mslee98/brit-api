/** 아이디 찾기 응답용. 길이≥4 → 앞2+***+뒤2, 아니면 **** */
export function maskLoginId(loginId: string): string {
  const id = loginId.trim();
  if (id.length < 4) {
    return '****';
  }
  return `${id.slice(0, 2)}***${id.slice(-2)}`;
}
