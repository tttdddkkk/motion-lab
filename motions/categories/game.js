/* モーション定義: ゲーム演出。会話シーンの上で起きる、短い見せ場の演出（docs/adr/0026）。motions.js が集めて MOTIONS にする。追加したら stories/motions.stories.js にも1行足す */
import { q } from '../dom.js';
import { cancelAll, settle } from '../runtime.js';

/**
 * ゲーム演出のデモに渡す道具。
 * a はアニメーションを ctx の再生速度に合わせて作る（duration と delay を ms で渡す）
 * @typedef {{
 *   root: HTMLElement,
 *   $: (selector: string) => HTMLElement,
 *   a: (el: Element, frames: Keyframe[], ms: number, extra?: { easing?: string, delay?: number, fill?: FillMode }) => Animation,
 * }} SceneEls
 */

/**
 * ゲーム演出のデモの共通部分。
 * ここが持つもの: 舞台（.gm）の用意、再生し直したときに前の再生を止めること、すべての動きの終了待ち。
 * 何がどう動くかは、呼び出し側が play（通常版）と reduced（動きを減らす版。transform / clip-path を使わない）で渡す。
 * 各要素の出入りは、1本の時間軸の上に delay で並べる（await を挟まないので、止めるときは cancelAll だけで済む）
 * @param {HTMLElement} stage
 * @param {import('../types.js').Ctx} ctx
 * @param {{ html: string, play: (els: SceneEls) => Animation[], reduced: (els: SceneEls) => Animation[] }} spec
 */
function sceneDemo(stage, ctx, { html, play, reduced }) {
  stage.innerHTML = `<div class="gm">${html}</div>`;
  const root = q(stage, '.gm');
  /** @type {SceneEls} */
  const els = {
    root,
    $: selector => q(root, selector),
    a: (el, frames, ms, { delay = 0, ...extra } = {}) =>
      el.animate(frames, { fill: 'both', ...extra, duration: ctx.dur(ms), delay: ctx.dur(delay) }),
  };
  const run = async () => {
    cancelAll(root);
    await Promise.all((ctx.reduced() ? reduced : play)(els).map(settle));
  };
  return { run };
}

/* 会話シーンの舞台: 人物のシルエットと、名前つきの台詞枠。line には台詞の HTML を渡す */
const talkScene = (/** @type {string} */ line) => `
  <div class="gm-scene">
    <div class="gm-figure" aria-hidden="true"></div>
    <div class="gm-box"><span class="gm-name">ミナト</span><p class="gm-line">${line}</p></div>
  </div>`;

/**
 * 入る → 見せる → 出る、を3つのアニメーションで並べる。見せている間は enter の最後の形を保つ。
 * 後から作ったアニメーションほど優先されるため、入る前の形（fill: backwards）を他の動きより優先したくないときは before に 'none' を渡す
 * @param {SceneEls['a']} a
 * @param {Element} el
 * @param {{ enter: Keyframe[], leave: Keyframe[], at?: number, inMs: number, holdMs: number, outMs: number, inEase?: string, outEase?: string, before?: FillMode }} p
 */
function enterHoldLeave(a, el, { enter, leave, at = 0, inMs, holdMs, outMs, inEase = 'linear', outEase = 'linear', before = 'backwards' }) {
  const { offset, easing, ...shown } = enter[enter.length - 1];
  return [
    a(el, enter, inMs, { delay: at, easing: inEase, fill: before }),
    a(el, [shown, shown], holdMs, { delay: at + inMs, fill: 'none' }),
    a(el, leave, outMs, { delay: at + inMs + holdMs, easing: outEase, fill: 'forwards' }),
  ];
}

/* 不透明度だけで 200ms で出て、holdMs 見せて、200ms で消える（動きを減らす版で使う）。peak は見せている間の不透明度 */
const fadeInOut = (/** @type {SceneEls['a']} */ a, /** @type {Element} */ el, /** @type {number} */ holdMs, peak = 1) =>
  enterHoldLeave(a, el, { enter: [{ opacity: 0 }, { opacity: peak }], leave: [{ opacity: peak }, { opacity: 0 }], inMs: 200, holdMs, outMs: 200 });

/* 割り込みの吹き出し: 叩きつける時間・見せる時間 */
const BURST = { in: 450, hold: 900 };
/* ゲージ: 減る前と後（%）、本体の減る時間、遅れて追う帯の待ちと時間 */
const GAUGE = { from: 80, to: 50, drop: 120, lag: 350, chase: 600 };
/* 打撃の赤と、ゲージの本体の緑 */
const HIT = '#ff5a5f';
const GREEN = '#4cc38a';
/* 選択肢: 選んだ行の色 */
const PICKED = { backgroundColor: '#6ea8ff', color: '#0b1220' };
const CHOICE_BASE = { backgroundColor: 'rgba(20, 26, 40, .92)', color: '#e8eaee' };   // .gm-choice の既定の色（CSS と同じ）
/* アイテムの提示: 中央で見せる時間・暗くした背景の不透明度 */
const PRESENT = { in: 500, hold: 1000, out: 300, dim: .6 };

/* 選択肢: 2番目の行を選ぶ時刻と、すべて消える時刻 */
const CHOICE = { pick: 1100, out: 2000 };

/**
 * 選択肢の時間軸: 各行が入る（enter）→ 2番目の行を選ぶ → すべて消える。
 * 選んだ行は色を変え（bump があれば弾ませ）、ほかの行は薄くする。入り方と弾み方は通常版と動きを減らす版で渡し分ける
 * @param {HTMLElement} root
 * @param {SceneEls['a']} a
 * @param {(el: Element, i: number) => Animation} enter
 * @param {(el: Element) => Animation} [bump]
 */
function choiceTimeline(root, a, enter, bump) {
  return [...root.querySelectorAll('.gm-choice')].flatMap((el, i) => {
    // 入る前の形は enter が持つので、選んだあとの見た目は before: 'none' にして enter を上書きしない
    const after = i === 1 ? { opacity: 1, ...PICKED } : { opacity: .3 };
    return [
      enter(el, i),
      ...enterHoldLeave(a, el, {
        enter: [i === 1 ? { opacity: 1, ...CHOICE_BASE } : { opacity: 1 }, after], leave: [after, { ...after, opacity: 0 }],
        at: CHOICE.pick, inMs: 200, holdMs: CHOICE.out - CHOICE.pick - 200, outMs: 200, before: 'none',
      }),
      ...(i === 1 && bump ? [bump(el)] : []),
    ];
  });
}

/** @type {import('../types.js').Motion[]} */
export const GAME_MOTIONS = [
  {
    id: 'burst-callout',
    cat: 'game',
    name: '割り込みの吹き出し',
    feel: '衝撃・決め台詞',
    use: '会話の流れを止める一声、技の宣言、見せ場の始まり',
    ms: BURST.in,
    msLabel: '吹き出しが叩きつけられて止まるまで',
    easing: 'cubic-bezier(.2, .9, .3, 1.3)',
    desc: '画面が一瞬白く光り、ギザギザの吹き出しが大きな状態から叩きつけられるように縮んで止まる。着地に合わせて会話シーンが左右に揺れる。0.9秒見せてから消える。時間は吹き出しが止まるまで。',
    setup: (stage, ctx) => sceneDemo(stage, ctx, {
      html: `${talkScene('それでは、話をまとめますね。')}
        <div class="gm-flash" aria-hidden="true"></div>
        <div class="gm-burst" role="status"><span>ストップ！</span></div>`,
      play: ({ $, a }) => [
        a($('.gm-flash'), [{ opacity: 0 }, { opacity: .85, offset: .2 }, { opacity: 0 }], 260, { easing: 'ease-out', fill: 'none' }),
        ...enterHoldLeave(a, $('.gm-burst'), {
          enter: [
            { transform: 'rotate(-4deg) scale(2.4)', opacity: 0 },
            { transform: 'rotate(-4deg) scale(.92)', opacity: 1, offset: .6 },
            { transform: 'rotate(-4deg) scale(1)', opacity: 1 },
          ],
          leave: [{ transform: 'rotate(-4deg) scale(1)', opacity: 1 }, { transform: 'rotate(-4deg) scale(1.1)', opacity: 0 }],
          inMs: BURST.in, holdMs: BURST.hold, outMs: 200, inEase: 'cubic-bezier(.2, .9, .3, 1.3)', outEase: 'ease-in',
        }),
        // 着地（.6 の位置）に合わせて揺らす。揺れ幅はだんだん小さくする
        a($('.gm-scene'), [0, -10, 9, -6, 3, 0].map(x => ({ transform: `translateX(${x}px)` })),
          360, { delay: BURST.in * .6, easing: 'linear', fill: 'none' }),
      ],
      // 光らせず、揺らさず、吹き出しを不透明度だけで出す。目立たせる役目は、台詞枠の赤い縁に持たせる
      reduced: ({ $, a }) => [
        ...fadeInOut(a, $('.gm-burst'), BURST.hold),
        a($('.gm-box'), [{ boxShadow: `0 0 0 2px ${HIT}` }, { boxShadow: `0 0 0 2px ${HIT}`, offset: .85 }, { boxShadow: '0 0 0 2px transparent' }],
          BURST.hold + 400, { easing: 'linear', fill: 'none' }),
      ],
    }),
    code: {
      css: `/* 吹き出しの形は clip-path の多角形（ギザギザ）。再生するときに親へ is-hit を付ける */
.is-hit .flash { animation: flash .26s ease-out; }
.is-hit .burst { animation: burst-in .45s cubic-bezier(.2, .9, .3, 1.3) both; }
.is-hit .scene { animation: shake .36s linear .27s; }
@keyframes flash {
  20% { opacity: .85; }
  from, to { opacity: 0; }
}
@keyframes burst-in {
  from { transform: rotate(-4deg) scale(2.4); opacity: 0; }
  60%  { transform: rotate(-4deg) scale(.92); opacity: 1; }
  to   { transform: rotate(-4deg) scale(1); opacity: 1; }
}
@keyframes shake {
  20% { transform: translateX(-10px); }
  40% { transform: translateX(9px); }
  60% { transform: translateX(-6px); }
  80% { transform: translateX(3px); }
}`,
      waapi: `flash.animate([{ opacity: 0 }, { opacity: .85, offset: .2 }, { opacity: 0 }],
  { duration: 260, easing: 'ease-out' });
burst.animate([
  { transform: 'rotate(-4deg) scale(2.4)', opacity: 0 },
  { transform: 'rotate(-4deg) scale(.92)', opacity: 1, offset: .6 },
  { transform: 'rotate(-4deg) scale(1)', opacity: 1 }
], { duration: 450, easing: 'cubic-bezier(.2, .9, .3, 1.3)', fill: 'both' });
// 着地（450ms の 60%）に合わせて、揺れ幅を小さくしながら揺らす
scene.animate([0, -10, 9, -6, 3, 0].map(x => ({ transform: \`translateX(\${x}px)\` })),
  { duration: 360, delay: 270 });`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 光らせず、揺らさない。吹き出しは不透明度だけで出し、台詞枠に赤い縁を付ける */
  .is-hit .flash, .is-hit .scene { animation: none; }
  .is-hit .burst { animation: burst-fade .2s linear both; }
  .is-hit .box { box-shadow: 0 0 0 2px #ff5a5f; }
}
@keyframes burst-fade {
  from { opacity: 0; }
  to   { opacity: 1; }
}`
    }
  },

  {
    id: 'gauge-drain',
    cat: 'game',
    name: 'ゲージの減少（遅れて追う帯）',
    feel: '痛手・緊張',
    use: '体力・残り回数・評価など、減ると困る値が減ったとき',
    ms: GAUGE.chase,
    msLabel: '遅れて追う帯が追いつくまで',
    easing: 'cubic-bezier(.3, 0, .2, 1)',
    desc: 'ゲージの本体が一瞬で減り、減った分は薄い赤の帯として残る。帯は少し遅れてから本体に追いつく。減った瞬間にゲージが小さく震え、減った量の数字が浮かんで消える。時間は帯が追いつくまで。',
    setup: (stage, ctx) => sceneDemo(stage, ctx, {
      html: `${talkScene('……その答えは、ちょっと違いますね。')}
        <div class="gm-hud">
          <span class="gm-hud-label">ライフ</span>
          <div class="gm-gauge" role="meter" aria-label="ライフ" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${GAUGE.to}">
            <div class="gm-gauge-trail"></div><div class="gm-gauge-fill"></div>
          </div>
          <span class="gm-dmg" aria-hidden="true">-${GAUGE.from - GAUGE.to}</span>
        </div>`,
      play: ({ $, a }) => [
        a($('.gm-gauge-fill'), [{ width: `${GAUGE.from}%` }, { width: `${GAUGE.to}%` }], GAUGE.drop, { easing: 'ease-out' }),
        a($('.gm-gauge-fill'), [{ backgroundColor: HIT }, { backgroundColor: HIT, offset: .3 }, { backgroundColor: GREEN }], 420, { easing: 'linear', fill: 'none' }),
        a($('.gm-gauge-trail'), [{ width: `${GAUGE.from}%` }, { width: `${GAUGE.to}%` }], GAUGE.chase, { delay: GAUGE.lag, easing: 'cubic-bezier(.3, 0, .2, 1)' }),
        a($('.gm-gauge'), [0, -4, 3, 0].map(x => ({ transform: `translateX(${x}px)` })), 240, { easing: 'linear', fill: 'none' }),
        a($('.gm-dmg'), [
          { transform: 'translateY(4px)', opacity: 0 },
          { transform: 'translateY(-6px)', opacity: 1, offset: .25 },
          { transform: 'translateY(-14px)', opacity: 0 },
        ], 900, { easing: 'ease-out' }),
      ],
      // 震えと数字の浮き上がりをやめ、帯は待たずに本体と一緒に減らす。色の変化は残す
      reduced: ({ $, a }) => [
        a($('.gm-gauge-fill'), [{ width: `${GAUGE.from}%`, backgroundColor: HIT }, { width: `${GAUGE.to}%`, backgroundColor: GREEN }], 300, { easing: 'linear' }),
        a($('.gm-gauge-trail'), [{ width: `${GAUGE.from}%` }, { width: `${GAUGE.to}%` }], 300, { easing: 'linear' }),
        ...fadeInOut(a, $('.gm-dmg'), 500),
      ],
    }),
    code: {
      css: `/* 本体（.fill）と、その後ろの薄い赤の帯（.trail）を重ねる。幅は --value（%）で決める */
.fill  { width: var(--value); transition: width .12s ease-out; }
.trail { width: var(--value); transition: width .6s cubic-bezier(.3, 0, .2, 1) .35s; }
.gauge.is-hit { animation: gauge-shake .24s linear; }
.gauge.is-hit .fill { animation: fill-hit .42s linear; }
@keyframes gauge-shake {
  33% { transform: translateX(-4px); }
  66% { transform: translateX(3px); }
}
@keyframes fill-hit {
  from, 30% { background-color: #ff5a5f; }
  to { background-color: #4cc38a; }
}`,
      waapi: `fill.animate([{ width: '80%' }, { width: '50%' }],
  { duration: 120, easing: 'ease-out', fill: 'forwards' });
// 帯は 350ms 待ってから、ゆっくり本体に追いつく
trail.animate([{ width: '80%' }, { width: '50%' }],
  { duration: 600, delay: 350, easing: 'cubic-bezier(.3, 0, .2, 1)', fill: 'forwards' });
gauge.animate([0, -4, 3, 0].map(x => ({ transform: \`translateX(\${x}px)\` })), { duration: 240 });
damage.animate([
  { transform: 'translateY(4px)', opacity: 0 },
  { transform: 'translateY(-6px)', opacity: 1, offset: .25 },
  { transform: 'translateY(-14px)', opacity: 0 }
], { duration: 900, easing: 'ease-out' });`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 震えない。帯は待たずに本体と一緒に減らし、色の変化だけ残す */
  .gauge.is-hit { animation: none; }
  .fill, .trail { transition: width .3s linear; }
}`
    }
  },

  {
    id: 'item-present',
    cat: 'game',
    name: 'アイテムの提示',
    feel: '決定的・どうだ',
    use: '持ち物・手がかり・カードを相手に見せる場面',
    ms: 500,
    msLabel: 'カードが中央に出て止まるまで',
    easing: 'cubic-bezier(.2, .8, .2, 1.15)',
    desc: '右上の持ち物の枠から、カードが大きくなりながら画面の中央へ飛び出す。背景が暗くなり、カードの縁が一度光る。1秒見せてから、元の枠へ縮んで戻る。時間は中央に出て止まるまで。',
    setup: (stage, ctx) => sceneDemo(stage, ctx, {
      html: `${talkScene('これを見てください。')}
        <div class="gm-slot" aria-hidden="true"></div>
        <div class="gm-dim" aria-hidden="true"></div>
        <div class="gm-card" role="img" aria-label="古い地図"><span class="gm-card-art"></span><b>古い地図</b><small>倉庫の棚で見つけた</small></div>`,
      play: ({ $, a }) => {
        const slot = $('.gm-slot'), card = $('.gm-card');
        // 持ち物の枠の中心へ、カードの中心をずらす（どちらも .gm からの位置。変形の影響を受けない offset で測る）
        const dx = slot.offsetLeft + slot.offsetWidth / 2 - (card.offsetLeft + card.offsetWidth / 2);
        const dy = slot.offsetTop + slot.offsetHeight / 2 - (card.offsetTop + card.offsetHeight / 2);
        const small = `translate(${dx}px, ${dy}px) scale(.2)`;
        const { in: IN, hold: HOLD, out: OUT, dim: DIM } = PRESENT;
        return [
          ...enterHoldLeave(a, card, {
            enter: [
              { transform: small, opacity: 0 },
              { transform: 'translate(0, 0) scale(1.06)', opacity: 1, offset: .7 },
              { transform: 'translate(0, 0) scale(1)', opacity: 1 },
            ],
            leave: [{ transform: 'translate(0, 0) scale(1)', opacity: 1 }, { transform: small, opacity: 0 }],
            inMs: IN, holdMs: HOLD, outMs: OUT, inEase: 'cubic-bezier(.2, .8, .2, 1.15)', outEase: 'cubic-bezier(.4, 0, 1, 1)',
          }),
          a(card, [
            { boxShadow: '0 0 0 0 rgba(255, 210, 63, .9), 0 16px 30px rgba(0, 0, 0, .5)' },
            { boxShadow: '0 0 0 14px rgba(255, 210, 63, 0), 0 16px 30px rgba(0, 0, 0, .5)' },
          ], 600, { delay: IN - 50, easing: 'ease-out', fill: 'none' }),
          ...enterHoldLeave(a, $('.gm-dim'), {
            enter: [{ opacity: 0 }, { opacity: DIM }], leave: [{ opacity: DIM }, { opacity: 0 }],
            inMs: 300, holdMs: IN + HOLD - 300, outMs: OUT, inEase: 'ease-out', outEase: 'ease-in',
          }),
        ];
      },
      // 飛ばさずに、中央のカードと暗い背景を不透明度だけで出し入れする。光る縁は細くして残す
      reduced: ({ $, a }) => [
        ...fadeInOut(a, $('.gm-card'), PRESENT.hold),
        ...fadeInOut(a, $('.gm-dim'), PRESENT.hold, PRESENT.dim),
        a($('.gm-card'), [{ boxShadow: '0 0 0 3px rgba(255, 210, 63, .9)' }, { boxShadow: '0 0 0 3px rgba(255, 210, 63, 0)' }], 600, { delay: 200, fill: 'none' }),
      ],
    }),
    code: {
      css: `/* カードは中央に置き、出す前は持ち物の枠の位置（--dx, --dy）に小さく重ねておく */
.card.is-shown { animation: present .5s cubic-bezier(.2, .8, .2, 1.15) both, glow .6s ease-out .45s; }
.dim.is-shown  { animation: dim-in .3s ease-out both; }
@keyframes present {
  from { transform: translate(var(--dx), var(--dy)) scale(.2); opacity: 0; }
  70%  { transform: translate(0, 0) scale(1.06); opacity: 1; }
  to   { transform: translate(0, 0) scale(1); opacity: 1; }
}
@keyframes glow {
  from { box-shadow: 0 0 0 0 rgba(255, 210, 63, .9); }
  to   { box-shadow: 0 0 0 14px rgba(255, 210, 63, 0); }
}
@keyframes dim-in { from { opacity: 0; } to { opacity: .6; } }
/* 戻すときは present を逆再生する（animation-direction: reverse、.3s） */`,
      waapi: `// 持ち物の枠の中心と、カードの中心の差（offset は変形の影響を受けない）
const dx = slot.offsetLeft + slot.offsetWidth / 2 - (card.offsetLeft + card.offsetWidth / 2);
const dy = slot.offsetTop + slot.offsetHeight / 2 - (card.offsetTop + card.offsetHeight / 2);
const small = \`translate(\${dx}px, \${dy}px) scale(.2)\`;
card.animate([
  { transform: small, opacity: 0 },
  { transform: 'translate(0, 0) scale(1.06)', opacity: 1, offset: .7 },
  { transform: 'translate(0, 0) scale(1)', opacity: 1 }
], { duration: 500, easing: 'cubic-bezier(.2, .8, .2, 1.15)', fill: 'both' });
dim.animate([{ opacity: 0 }, { opacity: .6 }], { duration: 300, easing: 'ease-out', fill: 'both' });
// 1秒見せたら、同じ道を縮みながら戻る
card.animate([{ transform: 'none', opacity: 1 }, { transform: small, opacity: 0 }],
  { duration: 300, delay: 1500, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' });`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 飛ばさずに、中央のカードを不透明度だけで出す。光る縁は細くして残す */
  .card.is-shown { animation: card-fade .2s linear both, glow-thin .6s .2s; }
}
@keyframes card-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes glow-thin {
  from { box-shadow: 0 0 0 3px rgba(255, 210, 63, .9); }
  to   { box-shadow: 0 0 0 3px rgba(255, 210, 63, 0); }
}`
    }
  },

  {
    id: 'choice-pick',
    cat: 'game',
    name: '選択肢の出現と決定',
    feel: '迷い・決断',
    use: '会話の分岐、行動の選択、クイズの回答',
    ms: 240,
    msLabel: '1つの選択肢が入るまで',
    easing: 'cubic-bezier(.2, .8, .2, 1)',
    desc: '3つの選択肢が、右から少しずつ遅れて滑り込む。1つが選ばれると、その行が光って一度弾み、ほかの行は薄くなる。少し見せてから、すべて消える。時間は1つの選択肢が入るまでで、行ごとの遅れは80ms。',
    setup: (stage, ctx) => sceneDemo(stage, ctx, {
      html: `${talkScene('どうしましょうか？')}
        <ul class="gm-choices" role="list">
          <li class="gm-choice">もう一度聞く</li><li class="gm-choice">あたりを調べる</li><li class="gm-choice">先へ進む</li>
        </ul>`,
      play: ({ root, a }) => choiceTimeline(root, a, (el, i) => a(el,
        [{ transform: 'translateX(36px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], 240,
        { delay: i * 80, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'backwards' }),
      el => a(el, [{ transform: 'scale(1)' }, { transform: 'scale(1.05)', offset: .4 }, { transform: 'scale(1)' }], 300, { delay: CHOICE.pick, easing: 'ease-out', fill: 'none' })),
      // 滑り込ませず、弾ませない。順に不透明度だけで出し、選んだ行は色で示す
      reduced: ({ root, a }) => choiceTimeline(root, a, (el, i) => a(el,
        [{ opacity: 0 }, { opacity: 1 }], 200, { delay: i * 80, easing: 'linear', fill: 'backwards' })),
    }),
    code: {
      css: `/* 行ごとに --i（0, 1, 2）を入れて、80ms ずつ遅らせる */
.choice {
  animation: choice-in .24s cubic-bezier(.2, .8, .2, 1) backwards;
  animation-delay: calc(var(--i) * 80ms);
}
@keyframes choice-in {
  from { transform: translateX(36px); opacity: 0; }
  to   { transform: translateX(0); opacity: 1; }
}
/* 決めたら、親に has-picked、選んだ行に is-picked を付ける */
.has-picked .choice { opacity: .3; transition: opacity .2s linear; }
.has-picked .choice.is-picked {
  opacity: 1; background: #6ea8ff; color: #0b1220;
  animation: picked .3s ease-out;
}
@keyframes picked {
  40% { transform: scale(1.05); }
}`,
      waapi: `choices.forEach((el, i) => el.animate(
  [{ transform: 'translateX(36px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }],
  { duration: 240, delay: i * 80, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'backwards' }
));

function pick(picked) {
  choices.forEach(el => {
    if (el === picked) {
      el.animate([
        { transform: 'scale(1)' },
        { transform: 'scale(1.05)', backgroundColor: '#6ea8ff', color: '#0b1220', offset: .4 },
        { transform: 'scale(1)', backgroundColor: '#6ea8ff', color: '#0b1220' }
      ], { duration: 300, easing: 'ease-out', fill: 'forwards' });
    } else {
      el.animate([{ opacity: 1 }, { opacity: .3 }], { duration: 200, fill: 'forwards' });
    }
  });
}`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 滑り込ませず、弾ませない。不透明度で順に出し、選んだ行は色だけで示す */
  .choice { animation-name: choice-fade; animation-duration: .2s; animation-timing-function: linear; }
  .has-picked .choice.is-picked { animation: none; }
}
@keyframes choice-fade {
  from { opacity: 0; }
  to   { opacity: 1; }
}`
    }
  },

  {
    id: 'stamp-slam',
    cat: 'game',
    name: 'スタンプを押す',
    feel: '確定・きっぱり',
    use: '判定・承認・クリアなど、結果が確定したことを示す',
    ms: 300,
    msLabel: 'スタンプが紙に着くまで',
    easing: 'cubic-bezier(.55, 0, .9, .4)',
    desc: '大きく浮いたスタンプが、速度を上げながら書類に落ちて止まる。着いた瞬間に書類が小さく沈み、インクのにじみが外へ広がって消える。時間はスタンプが着くまで。',
    setup: (stage, ctx) => sceneDemo(stage, ctx, {
      html: `<div class="gm-desk">
          <div class="gm-paper"><b>報告書</b><span></span><span></span><span></span><span></span>
            <div class="gm-stamp" role="status">承認</div>
          </div>
        </div>`,
      play: ({ $, a }) => [
        a($('.gm-stamp'), [
          { transform: 'rotate(-12deg) scale(2.6)', opacity: 0 },
          { transform: 'rotate(-12deg) scale(1.8)', opacity: .7, offset: .4 },
          { transform: 'rotate(-12deg) scale(1)', opacity: 1 },
        ], 300, { easing: 'cubic-bezier(.55, 0, .9, .4)' }),
        a($('.gm-stamp'), [
          { boxShadow: '0 0 0 0 rgba(214, 40, 58, .45)' },
          { boxShadow: '0 0 0 12px rgba(214, 40, 58, 0)' },
        ], 400, { delay: 300, easing: 'ease-out', fill: 'none' }),
        a($('.gm-paper'), [
          { transform: 'translateY(0) scale(1)' }, { transform: 'translateY(3px) scale(.985)' }, { transform: 'translateY(0) scale(1)' },
        ], 200, { delay: 280, easing: 'ease-out', fill: 'none' }),
      ],
      // 落とさず、沈ませない。スタンプを不透明度だけで出し、にじみは縁の色だけで残す
      reduced: ({ $, a }) => [
        a($('.gm-stamp'), [{ opacity: 0 }, { opacity: 1 }], 150, { easing: 'linear' }),
        a($('.gm-stamp'), [
          { boxShadow: '0 0 0 3px rgba(214, 40, 58, .45)' },
          { boxShadow: '0 0 0 3px rgba(214, 40, 58, 0)' },
        ], 400, { delay: 150, easing: 'ease-out', fill: 'none' }),
      ],
    }),
    code: {
      css: `/* スタンプは傾けて置いておき、押すときに is-stamped を付ける */
.stamp { transform: rotate(-12deg); opacity: 0; }
.stamp.is-stamped {
  opacity: 1;
  animation: stamp-down .3s cubic-bezier(.55, 0, .9, .4) both, ink .4s ease-out .3s;
}
.paper.is-stamped { animation: paper-bump .2s ease-out .28s; }
@keyframes stamp-down {
  from { transform: rotate(-12deg) scale(2.6); opacity: 0; }
  40%  { transform: rotate(-12deg) scale(1.8); opacity: .7; }
  to   { transform: rotate(-12deg) scale(1); opacity: 1; }
}
@keyframes ink {
  from { box-shadow: 0 0 0 0 rgba(214, 40, 58, .45); }
  to   { box-shadow: 0 0 0 12px rgba(214, 40, 58, 0); }
}
@keyframes paper-bump {
  50% { transform: translateY(3px) scale(.985); }
}`,
      waapi: `stamp.animate([
  { transform: 'rotate(-12deg) scale(2.6)', opacity: 0 },
  { transform: 'rotate(-12deg) scale(1.8)', opacity: .7, offset: .4 },
  { transform: 'rotate(-12deg) scale(1)', opacity: 1 }
], { duration: 300, easing: 'cubic-bezier(.55, 0, .9, .4)', fill: 'both' });
// 着いた瞬間（少し手前の 280ms）に書類を沈ませ、インクをにじませる
paper.animate([
  { transform: 'translateY(0) scale(1)' },
  { transform: 'translateY(3px) scale(.985)' },
  { transform: 'translateY(0) scale(1)' }
], { duration: 200, delay: 280, easing: 'ease-out' });
stamp.animate([
  { boxShadow: '0 0 0 0 rgba(214, 40, 58, .45)' },
  { boxShadow: '0 0 0 12px rgba(214, 40, 58, 0)' }
], { duration: 400, delay: 300, easing: 'ease-out' });`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* 落とさず、沈ませない。不透明度だけで出し、にじみは縁の色で残す */
  .stamp.is-stamped { animation: stamp-fade .15s linear both, ink-thin .4s ease-out .15s; }
  .paper.is-stamped { animation: none; }
}
@keyframes stamp-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes ink-thin {
  from { box-shadow: 0 0 0 3px rgba(214, 40, 58, .45); }
  to   { box-shadow: 0 0 0 3px rgba(214, 40, 58, 0); }
}`
    }
  },

  {
    id: 'keyword-mark',
    cat: 'game',
    name: '台詞のキーワード強調',
    feel: '気づき・ひっかかり',
    use: '台詞の中の重要な言葉、あとで使う手がかりを示す',
    ms: 400,
    msLabel: 'マーカーを引き終わるまで',
    easing: 'cubic-bezier(.3, 0, .2, 1)',
    desc: '台詞が出たあと、その中のキーワードだけ文字の色が変わり、下半分に蛍光ペンのマーカーが左から右へ引かれる。引き終わると、キーワードが一度だけ小さく弾む。時間はマーカーを引き終わるまで。',
    setup: (stage, ctx) => sceneDemo(stage, ctx, {
      html: talkScene('鍵は<span class="gm-key">青い箱</span>の中にしまったはずです。'),
      play: ({ $, a }) => [
        a($('.gm-line'), [{ opacity: 0 }, { opacity: 1 }], 200, { easing: 'linear', fill: 'backwards' }),
        a($('.gm-key'), [
          { backgroundSize: '0% 100%', color: CHOICE_BASE.color },
          { backgroundSize: '100% 100%', color: '#ffd23f' },
        ], 400, { delay: 500, easing: 'cubic-bezier(.3, 0, .2, 1)' }),
        a($('.gm-key'), [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], 260,
          { delay: 900, easing: 'ease-out', fill: 'none' }),
      ],
      // マーカーを引かず、弾ませない。下半分の塗り（内側の影）と文字の色を、その場でフェードして出す
      reduced: ({ $, a }) => [
        a($('.gm-line'), [{ opacity: 0 }, { opacity: 1 }], 200, { easing: 'linear', fill: 'backwards' }),
        a($('.gm-key'), [
          { boxShadow: 'inset 0 -.42em 0 rgba(255, 210, 63, 0)', color: CHOICE_BASE.color },
          { boxShadow: 'inset 0 -.42em 0 rgba(255, 210, 63, .45)', color: '#ffd23f' },
        ], 200, { delay: 500, easing: 'linear' }),
      ],
    }),
    code: {
      css: `/* マーカーは下半分だけ塗った背景。幅（background-size）を 0% から 100% に広げる */
.key {
  display: inline-block;
  background: linear-gradient(transparent 58%, rgba(255, 210, 63, .45) 58%) no-repeat 0 0 / 0% 100%;
}
.key.is-marked {
  animation: mark .4s cubic-bezier(.3, 0, .2, 1) .5s forwards, key-pop .26s ease-out .9s;
}
@keyframes mark {
  to { background-size: 100% 100%; color: #ffd23f; }
}
@keyframes key-pop {
  50% { transform: scale(1.12); }
}`,
      waapi: `key.animate([
  { backgroundSize: '0% 100%', color: '#e8eaee' },
  { backgroundSize: '100% 100%', color: '#ffd23f' }
], { duration: 400, delay: 500, easing: 'cubic-bezier(.3, 0, .2, 1)', fill: 'forwards' });
key.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }],
  { duration: 260, delay: 900, easing: 'ease-out' });`,
      reduced: `@media (prefers-reduced-motion: reduce) {
  /* マーカーを引かず、弾ませない。下半分の塗りを内側の影にして、色と一緒にフェードで出す */
  .key.is-marked { animation: key-fade .2s linear .5s forwards; }
}
@keyframes key-fade {
  from { box-shadow: inset 0 -.42em 0 rgba(255, 210, 63, 0); }
  to   { box-shadow: inset 0 -.42em 0 rgba(255, 210, 63, .45); color: #ffd23f; }
}`
    }
  },
];
