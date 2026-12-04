/**
 * 最小 OpenAI 兼容客户端。
 *
 * 导师（本地 Ollama）和教授（DeepSeek）都是 /chat/completions 接口，
 * 所以一份代码通吃，只差 baseURL / key / 模型名。
 *
 * 注意：这里是浏览器直连，API Key 只从内存里的 settings 拿，不写任何文件。
 */

export async function chat({
  baseURL,
  apiKey,
  model,
  messages,
  temperature = 0.2,
  maxTokens,
  reasoningEffort,
  signal,
}) {
  if (!baseURL) throw new Error('没有配置接口地址');
  if (!model) throw new Error('没有配置模型名');

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const response = await fetch(`${trimSlash(baseURL)}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages,
      temperature,
      stream: false,
      // 不显式给上限时按服务商默认（DeepSeek 是 4096），长输出会被截断
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
      // 本地推理模型（如 qwen3.5）默认会先生成一大段思考，思考会把 max_tokens
      // 烧光导致正文为空。Ollama 认这个字段，传 none 即关掉。
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    }),
    signal,
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`模型返回 ${response.status}：${body.slice(0, 200) || response.statusText}`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('模型没有返回内容');
  return content;
}

function trimSlash(value) {
  return String(value).replace(/\/+$/, '');
}
