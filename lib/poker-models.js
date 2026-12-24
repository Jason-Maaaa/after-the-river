// Canonical chat-completion IDs. Legacy rooms and decisions always used Flash.
export const AI_MODELS = [
  {id:'deepseek-flash', label:'DeepSeek V4.1 Flash'},
  {id:'deepseek-v4-pro', label:'DeepSeek V4 Pro'},
];
export const DEFAULT_MODEL = AI_MODELS[0].id;
export function requireModel(id = DEFAULT_MODEL) {
  if (!AI_MODELS.some(model => model.id === id)) throw Error('不支持的牌手模型');
  return id;
}
