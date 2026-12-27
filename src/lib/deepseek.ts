import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { wrapLanguageModel } from 'ai';
import { defaultLlmGateMiddleware } from '@/agent/llm-gate-middleware';

/**
 * 创建 DeepSeek provider 实例。
 * 优先使用调用方传入的 apiKey（前端设置），否则回退环境变量。
 *
 * 返回的 model 已套上 LlmGate middleware：每次真实模型请求都会先向 llmGate 申请槽位
 * （并发上限 / 排队 / 优先级 / 超时 / 429 cooldown / 重试）。
 */
export function createDeepseek(apiKey?: string) {
  const provider = createOpenAICompatible({
    baseURL: 'https://api.deepseek.com/v1',
    name: 'deepseek',
    apiKey: apiKey || process.env.DEEPSEEK_API_KEY,
  });

  const wrapped: any = (modelId: string) =>
    wrapLanguageModel({
      model: provider(modelId),
      middleware: defaultLlmGateMiddleware,
    });

  // 保留 provider 上的其他方法（languageModel / embeddingModel …）
  try {
    Object.assign(wrapped, provider);
  } catch {
    /* ignore */
  }

  return wrapped as typeof provider;
}

/** 默认实例（环境变量 key） */
export const deepseek = createDeepseek();
