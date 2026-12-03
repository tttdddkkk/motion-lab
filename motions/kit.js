/* 操作できるデモの共通部分（ゲーム演出・入れ替え）。描き直し、待ちの取り消し、演出中のタップで飛ばす、素材の枠 */
import { q, qa } from './dom.js';
import { cancelAll, settle } from './runtime.js';

/* 再生し直しで止めた待ち・アニメーションの例外は、止めただけなので握りつぶす */
const CANCELLED = Symbol('cancelled');
const ignoreStop = (/** @type {unknown} */ e) => {
  if (e !== CANCELLED && !(e instanceof DOMException && e.name === 'AbortError')) throw e;
};

/**
 * デモの道具一式。描き直すたびに作り直す（前の描画の待ちは、そのとき取り消す）。
 * @param {HTMLElement} root
 * @param {import('./types.js').Ctx} ctx
 */
export function makeKit(root, ctx) {
  // 別のデモに描き換えられた（root がステージから外れた）か、一度文書に入ったあと外された（ストーリーの切り替えなど）ら false。
  // 文書に入る前（ストーリーの描画中）は生きているとみなす
  const stage = root.parentElement;
  let attached = false;
  const alive = () => {
    if (root.parentElement !== stage) return false;
    if (root.isConnected) attached = true;
    return root.isConnected || !attached;
  };
  /** @type {Set<{ fire: () => void, cancel: () => void }>} */
  const timers = new Set();
  /** @type {Set<Promise<unknown>>} */
  const active = new Set();
  let skipping = false;
  let disposed = false;
  const kit = {
    root,
    reduced: () => ctx.reduced(),
    /** 一続きの演出（autoplay など）が進んでいる最中か */
    busy: () => active.size > 0,
    $: (/** @type {string} */ selector) => q(root, selector),
    $$: (/** @type {string} */ selector) => qa(root, selector),
    /**
     * 再生速度を反映してアニメーションを作る。飛ばしている最中なら、すぐ終わりの状態にする
     * @param {Element} el
     * @param {Keyframe[]} frames
     * @param {number} ms
     * @param {{ delay?: number, easing?: string, fill?: FillMode, iterations?: number }} [extra]
     */
    a(el, frames, ms, { delay = 0, ...extra } = {}) {
      if (!alive()) throw CANCELLED;   // 描き換えられたら、残った演出はそこで止める
      const anim = el.animate(frames, { fill: 'both', ...extra, duration: ctx.dur(ms), delay: ctx.dur(delay) });
      if (skipping) anim.finish();
      return anim;
    },
    /** ms だけ待つ。描き直されたら CANCELLED で終わる。飛ばしている最中は待たない */
    wait(/** @type {number} */ ms) {
      if (skipping) return Promise.resolve();
      if (disposed || !alive()) return Promise.reject(CANCELLED);
      return new Promise((resolve, reject) => {
        const t = {
          fire: () => { clearTimeout(id); timers.delete(t); resolve(undefined); },
          cancel: () => { clearTimeout(id); timers.delete(t); reject(CANCELLED); },
        };
        const id = setTimeout(() => (alive() ? t.fire() : t.cancel()), ctx.dur(ms));
        timers.add(t);
      });
    },
    /** アニメーションがすべて終わるまで待つ */
    done: (/** @type {Animation[]} */ anims) => Promise.all(anims.map(x => x.finished)),
    /** 一続きの演出を始める。演出が続いている間は busy になり、タップで飛ばせる */
    play(/** @type {() => Promise<unknown>} */ fn) {
      const p = Promise.resolve().then(fn).catch(ignoreStop);
      active.add(p);
      p.then(() => active.delete(p));
      return p;
    },
    /** 要素の位置と大きさ（root から。変形の影響を受けない offset で測る） */
    pos(/** @type {HTMLElement} */ el) {
      let x = 0, y = 0;
      for (let n = /** @type {HTMLElement | null} */ (el); n && n !== root; n = /** @type {HTMLElement | null} */ (n.offsetParent)) {
        x += n.offsetLeft; y += n.offsetTop;
      }
      return { x, y, w: el.offsetWidth, h: el.offsetHeight, cx: x + el.offsetWidth / 2, cy: y + el.offsetHeight / 2 };
    },
    dispose() {
      disposed = true;
      [...timers].forEach(t => t.cancel());
      cancelAll(root);
    },
  };

  /* 演出中のタップは、操作ではなく「飛ばす」として扱う。演出が終わるまで、待ちとアニメーションを先送りし続ける */
  const skip = async () => {
    skipping = true;
    try {
      for (let i = 0; i < 100 && active.size; i++) {
        root.getAnimations({ subtree: true }).forEach(x => { if (Number.isFinite(Number(x.effect?.getComputedTiming().endTime))) x.finish(); });
        [...timers].forEach(t => t.fire());
        await new Promise(r => setTimeout(r, 0));
      }
    } finally {
      skipping = false;
    }
  };
  root.addEventListener('click', e => {
    if (!active.size) return;
    e.stopPropagation();
    e.preventDefault();
    skip();
  }, true);
  return kit;
}

/** @typedef {ReturnType<typeof makeKit>} Kit */

/**
 * 操作できるデモの共通部分。
 * run は、描き直してから autoplay（操作の見本）を流し、すべての動きが終わるまで待つ。
 * init は描き直すたびに呼ばれ、操作（クリックなど）を結び付けて、autoplay が使う操作の関数を返す
 * @template T
 * @param {HTMLElement} stage
 * @param {import('./types.js').Ctx} ctx
 * @param {{ cls: string, html: string, init: (k: Kit) => T, autoplay: (k: Kit, api: T) => Promise<unknown> }} spec
 */
export function demo(stage, ctx, { cls, html, init, autoplay }) {
  /** @type {Kit | null} */
  let kit = null;
  const mount = () => {
    kit?.dispose();
    stage.innerHTML = `<div class="${cls}${ctx.reduced() ? ' is-reduced' : ''}">${html}</div>`;
    const k = kit = makeKit(q(stage, `.${cls}`), ctx);
    return { k, api: init(k) };
  };
  mount();
  const run = async () => {
    const { k, api } = mount();
    await k.play(() => autoplay(k, api));
    await Promise.all(k.root.getAnimations({ subtree: true }).map(settle));
  };
  return { run };
}

/* 差し替える素材の枠。label は何の素材かを書く */
export const asset = (/** @type {string} */ label, cls = '') => `<div class="asset-frame ${cls}"><span>${label}</span></div>`;

/* 押した瞬間の反応（沈む）。pointerdown で呼ぶと、離すのを待たずに返せる */
export const press = (/** @type {Kit} */ k, /** @type {Element} */ el) => k.a(el, k.reduced()
  ? [{ filter: 'brightness(1)' }, { filter: 'brightness(1.5)', offset: .3 }, { filter: 'brightness(1)' }]
  : [{ transform: 'scale(1)' }, { transform: 'scale(.92)', offset: .3 }, { transform: 'scale(1)' }],
180, { easing: 'ease-out', fill: 'none' });
