/* DOM の共通の道具（ビューアとモーションで使う）。
   要素を取る q / qa は、見つからないときに null のまま進めず、何を探したかが分かる例外にする */

/**
 * 要素を1つ取る。
 * @param {ParentNode} root
 * @param {string} selector
 * @returns {HTMLElement}
 */
export function q(root, selector) {
  const el = root.querySelector(selector);
  if (!el) throw new Error(`要素が見つからない: ${selector}`);
  return /** @type {HTMLElement} */ (el);
}

/**
 * 要素をすべて配列で取る。
 * @param {ParentNode} root
 * @param {string} selector
 * @returns {HTMLElement[]}
 */
export function qa(root, selector) {
  return /** @type {HTMLElement[]} */ ([...root.querySelectorAll(selector)]);
}

/** HTML に埋め込む文字列をエスケープする */
export const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * text をクリップボードにコピーし、結果（「コピーしました」/「失敗」）を button に少しのあいだ出す。
 * 元の表示は data-label に覚えておく（続けて押されても、結果の文言を元の表示と取り違えない）。
 * @param {HTMLElement} button
 * @param {string} text
 */
export async function copyWithFeedback(button, text) {
  const label = button.dataset.label ??= button.textContent ?? '';
  try { await navigator.clipboard.writeText(text); button.textContent = 'コピーしました'; }
  catch { button.textContent = '失敗'; }
  setTimeout(() => { button.textContent = label; }, 1200);
}
