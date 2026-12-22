export const MIN_GLOSSES_FOR_TRANSLATION = 4;
export const VIT5_DRAFT_MODEL = 'local-vit5-base-v7';

export type DraftWarning = 'signed-time' | 'extra-time' | 'signed-negation';

export type NeuralDraft =
  | { status: 'translated'; text: string; warnings: DraftWarning[] }
  | { status: 'disabled' | 'unavailable' | 'abstain' | 'skipped' };

export const draftWarningText: Record<DraftWarning, string> = {
  'signed-time': 'Mốc thời gian đã ký có thể bị thiếu hoặc thay đổi.',
  'extra-time': 'Bản dịch có thể thêm hoặc lặp mốc thời gian.',
  'signed-negation': 'Bản dịch có thể thiếu ý phủ định.',
};
