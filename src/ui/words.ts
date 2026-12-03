/** Words returned by the connect engine. Keep the displayed and copied sheet text identical. */
export const connectWords = {
  prompt: {
    ko: 'Aphrodite를 MCP 서버로 연결해 줘.\n이름: aphrodite · 방식: stdio\n실행할 것: {path}\n사용자 범위로 추가하고, 다시 시작해야 하면 알려 줘.',
    en: 'Add Aphrodite as an MCP server.\nName: aphrodite · Type: stdio\nCommand: {path}\nAdd it for my user, and tell me if I need to restart.',
  },
  connected: {ko:'연결됐어요.',en:'Connected.'},
  disconnected: {ko:'연결을 끊었어요.',en:'Disconnected.'},
  restart: {ko:'열려 있던 도구를 다시 시작해 주세요.',en:'Restart the tool if it was open.'},
  needs_confirmation: {ko:'기존 연결을 백업하고 바꿀까요?',en:'Back up and replace the existing connection?'},
  failed: {ko:'연결 설정을 바꾸지 못했어요.',en:'Could not change the connection.'},
  cli_timeout: {ko:'도구가 제시간에 응답하지 않았어요.',en:'The tool took too long to respond.'},
  backup_unavailable: {ko:'기존 연결을 백업할 수 없어요.',en:'The existing connection could not be backed up.'},
} as const;
