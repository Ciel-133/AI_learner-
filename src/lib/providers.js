/**
 * 常见模型服务商预设。
 *
 * 只需要选服务商，接口地址和模型名自动填好，不用记 URL。
 * cors 字段是实测的浏览器直连能力（OPTIONS 预检是否回 access-control-allow-origin）：
 *   true  = 可以直接在浏览器里调
 *   false = 未放行 CORS，浏览器直连会被拦
 *   null  = 未测或测不到
 */

export const PROVIDERS = [
  {
    id: 'ollama',
    label: '本地 Ollama（免费）',
    baseURL: 'http://127.0.0.1:11434/v1',
    models: ['qwen3.5:9b', 'qwen3.5:4b'],
    needsKey: false,
    cors: true,
    note: '不花钱、不上传数据，速度取决于本机显卡。用前先 ollama serve。',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek 深度求索',
    baseURL: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    needsKey: true,
    cors: true,
    consoleUrl: 'https://platform.deepseek.com/api_keys',
    note: '便宜、中文好。deepseek-chat 日常够用；reasoner 更慢更贵。',
  },
  {
    id: 'moonshot',
    label: 'Moonshot 月之暗面（Kimi）',
    baseURL: 'https://api.moonshot.cn/v1',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'kimi-latest'],
    needsKey: true,
    cors: true,
    consoleUrl: 'https://platform.moonshot.cn/console/api-keys',
    note: '长文本表现好。',
  },
  {
    id: 'siliconflow',
    label: '硅基流动 SiliconFlow',
    baseURL: 'https://api.siliconflow.cn/v1',
    models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct', 'Qwen/Qwen2.5-7B-Instruct'],
    needsKey: true,
    cors: true,
    consoleUrl: 'https://cloud.siliconflow.cn/account/ak',
    note: '一个 key 调很多开源模型，部分模型有小额免费额度。',
  },
  {
    id: 'dashscope',
    label: '阿里通义千问',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-plus', 'qwen-turbo', 'qwen-max'],
    needsKey: true,
    cors: true,
    consoleUrl: 'https://bailian.console.aliyun.com/',
    note: 'OpenAI 兼容模式，国内访问稳定。',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter（聚合）',
    baseURL: 'https://openrouter.ai/api/v1',
    models: ['deepseek/deepseek-chat', 'google/gemini-2.0-flash-001', 'openai/gpt-4o-mini'],
    needsKey: true,
    cors: true,
    consoleUrl: 'https://openrouter.ai/keys',
    note: '一个 key 调几十家模型，按美元计费。',
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4-flash', 'glm-4-plus', 'glm-4-air'],
    needsKey: true,
    cors: false,
    consoleUrl: 'https://bigmodel.cn/usercenter/apikeys',
    note: '实测未放行浏览器 CORS，直连会被拦，需要自备转发。',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4o'],
    needsKey: true,
    cors: null,
    consoleUrl: 'https://platform.openai.com/api-keys',
    note: '本机实测 api.openai.com 连不上，需要梯子才能用。',
  },
  {
    id: 'custom',
    label: '自定义（自己填地址）',
    baseURL: '',
    models: [],
    needsKey: true,
    cors: null,
    note: '任何 OpenAI 兼容接口都行，把完整的 /v1 地址填进「接口地址」。',
  },
];

const CUSTOM = PROVIDERS.find((provider) => provider.id === 'custom');

export function getProvider(id) {
  return PROVIDERS.find((provider) => provider.id === id) ?? null;
}

/** 根据当前接口地址反查是哪家服务商，反查不到就归为自定义 */
export function findProviderByBaseURL(baseURL) {
  const target = trimSlash(baseURL);
  if (!target) return CUSTOM;
  return (
    PROVIDERS.find((provider) => provider.baseURL && trimSlash(provider.baseURL) === target) ?? CUSTOM
  );
}

function trimSlash(value) {
  return String(value ?? '').replace(/\/+$/, '');
}
