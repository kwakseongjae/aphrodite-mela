/** Shared detector for wording that falsely claims blanket reading after find and screenshot require permission. */
export const BLANKET_READ =
  /\b(?:can always read|reading is always(?: allowed| open)|reading works without it)\b|\bit can already read;|읽기는 언제나 열려 있습니다|읽기는 이미 할 수 있고|(?:이\s+)?보드를\s+언제나\s+읽을\s+수\s+있|언제나\s+읽을\s+수\s+있(?:습니다|어요)/i;

export const BLANKET_READ_SAMPLES: readonly string[] = [
  'An agent can always read any board.',
  'An agent on this Mac can always read this board — its pages, components and tokens.',
  'Reading is always allowed; writing needs permission.',
  'Reading is always open.',
  'Reading works without it.',
  'It can already read; allow it to write.',
  '읽기는 언제나 열려 있습니다. 쓰기는 허용하기 전까지 막혀 있습니다.',
  '읽기는 이미 할 수 있고, 허용하면 고칠 수도 있습니다.',
  '이 Mac의 에이전트는 이 보드를 언제나 읽을 수 있습니다. 페이지·컴포넌트·토큰이요.',
];
