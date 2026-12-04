/**
 * 设置页：导师（本地 Ollama）与教授（云端）两组模型配置
 *
 * API Key 只存进本浏览器的 localStorage，不写文件、不进源码。
 * 界面上只回显遮罩后的尾部，避免录屏/截图时漏光。
 */
import { state, update } from '../../store.js';
import { chat } from '../../lib/llm.js';
import { PROVIDERS, findProviderByBaseURL, getProvider } from '../../lib/providers.js';
import { escapeHtml } from '../../lib/utils.js';

let rootEl = null;

export function mountSettings(root) {
  if (!root) return;
  rootEl = root;

  rootEl.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (!action) return;

    if (action === 'save') save();
    if (action === 'test-mentor') testModel('mentor');
    if (action === 'test-professor') testModel('professor');
    if (action === 'clear-key') clearKey();
  });

  // 选服务商时自动填接口地址与模型名；不整体重渲染，避免抹掉用户刚填的其他字段
  rootEl.addEventListener('change', (event) => {
    const select = event.target.closest('.provider-select');
    if (!select) return;
    applyProvider(select.dataset.target, select.value);
  });

  render();
}

function render() {
  const { mentor, professor } = state.settings;
  const mentorProvider = findProviderByBaseURL(mentor.baseURL);
  const professorProvider = findProviderByBaseURL(professor.baseURL);
  const keyLabel = professor.apiKey
    ? `（已保存 ${mask(professor.apiKey)}）`
    : '（尚未填写）';

  rootEl.innerHTML = `
    <div class="panel">
      <h2 class="panel__title">模型设置</h2>
      <p class="panel__note">
        API Key 只保存在这台电脑的浏览器里：不进源码、不进 Git 仓库。
        但同一浏览器下的其他使用者能在开发者工具里看到它，公用电脑慎填。
      </p>

      <h3 class="settings__group">导师模型 · 本地（处理基础任务，不花钱）</h3>
      <label class="field">
        <span class="field__label">服务商</span>
        <select class="field__input provider-select" data-target="mentor">
          ${providerOptions(mentorProvider)}
        </select>
      </label>
      <label class="field">
        <span class="field__label">接口地址</span>
        <input class="field__input" id="mentor-base" value="${escapeHtml(mentor.baseURL)}" />
      </label>
      <label class="field">
        <span class="field__label">模型名</span>
        <input class="field__input" id="mentor-model" list="mentor-models" value="${escapeHtml(
          mentor.model,
        )}" />
        <datalist id="mentor-models">${modelOptions(mentorProvider)}</datalist>
      </label>
      <p class="settings__hint" id="mentor-hint">${providerHint(mentorProvider)}</p>
      <p class="settings__row">
        <button type="button" class="btn" data-action="test-mentor">测试连接</button>
        <span class="settings__result" id="test-mentor-result"></span>
      </p>

      <h3 class="settings__group">教授模型 · 云端（处理复杂任务与校验）</h3>
      <label class="field">
        <span class="field__label">服务商</span>
        <select class="field__input provider-select" data-target="professor">
          ${providerOptions(professorProvider)}
        </select>
      </label>
      <label class="field">
        <span class="field__label">接口地址</span>
        <input class="field__input" id="professor-base" value="${escapeHtml(professor.baseURL)}" />
      </label>
      <label class="field">
        <span class="field__label">模型名</span>
        <input class="field__input" id="professor-model" list="professor-models" value="${escapeHtml(
          professor.model,
        )}" />
        <datalist id="professor-models">${modelOptions(professorProvider)}</datalist>
      </label>
      <p class="settings__hint" id="professor-hint">${providerHint(professorProvider)}</p>
      <label class="field">
        <span class="field__label">API Key ${keyLabel}</span>
        <input class="field__input" id="professor-key" type="password" autocomplete="off"
          placeholder="${professor.apiKey ? '留空则沿用已保存的 key' : '粘贴你的 API Key'}" />
      </label>
      <p class="settings__row">
        <button type="button" class="btn" data-action="test-professor">测试连接</button>
        ${
          professor.apiKey
            ? '<button type="button" class="btn btn--danger" data-action="clear-key">清除 Key</button>'
            : ''
        }
        <span class="settings__result" id="test-professor-result"></span>
      </p>

      <h3 class="settings__group">提炼设置</h3>
      <label class="field">
        <span class="field__label">用什么模型提炼题目</span>
        <select class="field__input" id="extract-with">
          <option value="off"${
            (state.settings.extract?.with ?? 'off') === 'off' ? ' selected' : ''
          }>关闭 —— 不用 AI 出题（推荐）</option>
          <option value="auto"${
            state.settings.extract?.with === 'auto' ? ' selected' : ''
          }>自动（配了教授就用教授）</option>
          <option value="professor"${
            state.settings.extract?.with === 'professor' ? ' selected' : ''
          }>只用教授（更准、花钱）</option>
          <option value="mentor"${
            state.settings.extract?.with === 'mentor' ? ' selected' : ''
          }>只用导师（免费、容易出废题）</option>
        </select>
      </label>
      <label class="field">
        <span class="field__label">投票遍数（0 = 自动：教授 1 遍、导师 3 遍）</span>
        <input class="field__input" id="extract-rounds" type="number" min="0" max="5"
          value="${Number(state.settings.extract?.rounds ?? 0)}" />
      </label>

      <div class="dialog__actions">
        <button type="button" class="btn btn--accent" data-action="save">保存设置</button>
      </div>
    </div>`;
}

function save() {
  const read = (id) => rootEl.querySelector(id)?.value.trim() ?? '';
  const nextKey = read('#professor-key');

  update((s) => {
    s.settings.mentor.baseURL = read('#mentor-base');
    s.settings.mentor.model = read('#mentor-model');
    s.settings.professor.baseURL = read('#professor-base');
    s.settings.professor.model = read('#professor-model');
    // 留空表示不改动已保存的 key，避免误清
    if (nextKey) s.settings.professor.apiKey = nextKey;
    s.settings.extract = {
      with: rootEl.querySelector('#extract-with')?.value ?? 'auto',
      rounds: Math.max(0, Number(rootEl.querySelector('#extract-rounds')?.value) || 0),
    };
  }, 'settings:save');

  render();
}

function clearKey() {
  if (!confirm('确定清除已保存的 API Key？')) return;
  update((s) => {
    s.settings.professor.apiKey = '';
  }, 'settings:clear-key');
  render();
}

async function testModel(kind) {
  save(); // 先把表单里的最新值存下来，再拿它去测
  const target = kind === 'mentor' ? state.settings.mentor : state.settings.professor;
  const slot = rootEl.querySelector(
    kind === 'mentor' ? '#test-mentor-result' : '#test-professor-result',
  );
  if (slot) slot.textContent = '测试中…';

  const startedAt = Date.now();
  try {
    const reply = await chat({
      ...target,
      temperature: 0,
      messages: [{ role: 'user', content: '只回答两个字：收到' }],
    });
    if (slot) {
      slot.textContent = `✓ ${((Date.now() - startedAt) / 1000).toFixed(1)}s · ${reply
        .trim()
        .slice(0, 20)}`;
      slot.dataset.state = 'ok';
    }
  } catch (err) {
    if (slot) {
      slot.textContent = `✗ ${err.message.slice(0, 120)}`;
      slot.dataset.state = 'error';
    }
  }
}

/* ---------------- 服务商预设 ---------------- */

function applyProvider(kind, providerId) {
  const provider = getProvider(providerId);
  if (!provider) return;

  const baseInput = rootEl.querySelector(`#${kind}-base`);
  const modelInput = rootEl.querySelector(`#${kind}-model`);
  if (provider.baseURL && baseInput) baseInput.value = provider.baseURL;
  if (provider.models[0] && modelInput) modelInput.value = provider.models[0];

  const hint = rootEl.querySelector(`#${kind}-hint`);
  if (hint) hint.innerHTML = providerHint(provider);

  // 换了服务商，模型候选也要跟着换
  const datalist = rootEl.querySelector(`#${kind}-models`);
  if (datalist) datalist.innerHTML = modelOptions(provider);
}

function providerOptions(current) {
  const currentId = current?.id ?? 'custom';
  return PROVIDERS.map(
    (provider) =>
      `<option value="${provider.id}"${
        provider.id === currentId ? ' selected' : ''
      }>${escapeHtml(provider.label)}</option>`,
  ).join('');
}

function modelOptions(provider) {
  return (provider?.models ?? [])
    .map((model) => `<option value="${escapeHtml(model)}"></option>`)
    .join('');
}

function providerHint(provider) {
  if (!provider) return '';
  const bits = [];

  if (provider.cors === false) {
    bits.push('<span class="settings__warn">⚠ 该服务未放行浏览器 CORS，直连会被拦</span>');
  }
  if (provider.needsKey === false) {
    bits.push('<span class="settings__ok">本地模型，不需要 API Key</span>');
  }
  if (provider.consoleUrl) {
    bits.push(`<a href="${provider.consoleUrl}" target="_blank" rel="noreferrer">获取 API Key</a>`);
  }
  if (provider.note) bits.push(escapeHtml(provider.note));

  return bits.join(' · ');
}

/** 只露尾部四位，给界面回显用 */
function mask(key) {
  const text = String(key);
  return text.length <= 8 ? '****' : `${text.slice(0, 3)}****${text.slice(-4)}`;
}
