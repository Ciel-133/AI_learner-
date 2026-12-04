/**
 * 通用弹窗：一个 <dialog> 外壳 + 内容区 + data-action 事件分发
 *
 * 用法：
 *   const dialog = createDialog({ onAction: (action) => { ... }, onClose: () => {} });
 *   dialog.open('<h2>标题</h2><div class="dialog__actions"><button data-action="save">保存</button></div>');
 *
 * 点按钮时根据 closest('[data-action]') 把 action 交给 onAction，
 * 点背板 / 右上角 × 直接关闭。
 */
export function createDialog({ onAction, onClose, canClose } = {}) {
  const el = document.createElement('dialog');
  el.className = 'dialog';
  el.innerHTML = `
    <div class="dialog__inner">
      <button type="button" class="dialog__close" data-action="close" aria-label="关闭">×</button>
      <div class="dialog__content"></div>
    </div>`;
  const content = el.querySelector('.dialog__content');
  document.body.append(el);

  el.addEventListener('click', (event) => {
    // 点背板关闭（canClose 返回 false 时不允许，防误触）
    if (event.target === el) {
      if (canClose?.() !== false) el.close();
      return;
    }
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action) onAction?.(action, content);
  });

  el.addEventListener('close', () => onClose?.());

  return {
    el,
    content,
    open(html) {
      content.innerHTML = html;
      if (!el.open) el.showModal();
    },
    close() {
      el.close();
    },
    get isOpen() {
      return el.open;
    },
  };
}
