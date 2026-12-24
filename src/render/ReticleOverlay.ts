// Exact perspective-projected 2D SVG FFP MIL reticle calibrated to live container clientHeight.
// Formula (SPEC.md 5.2):
//   vFOV = 2 * atan(tan(baseVFov / 2) / zoom)
//   deltaP(m) = (H / 2) * tan(m * 0.001) / tan(vFOV / 2)

import { BaseWeapon } from '../sim/BaseWeapon.ts';
import { CLICK_MIL, MIL_TO_RAD } from '../sim/types.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

export class ReticleOverlay {
  readonly svg: SVGSVGElement;
  private readonly container: HTMLElement;
  private visible = true;
  private lastKey = '';

  constructor(container: HTMLElement) {
    this.container = container;
    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('class', 'reticle-svg');
    this.svg.style.position = 'absolute';
    this.svg.style.inset = '0';
    this.svg.style.width = '100%';
    this.svg.style.height = '100%';
    this.svg.style.pointerEvents = 'none';
    this.svg.style.userSelect = 'none';
    container.appendChild(this.svg);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.svg.style.display = visible ? 'block' : 'none';
  }

  update(weapon: BaseWeapon, vFovRad: number, force = false): void {
    if (!this.visible) return;

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;

    const sight = weapon.activeSight;
    const key = `${w}x${h}|${sight.profile.id}|${sight.currentZoom.toFixed(3)}|${vFovRad.toFixed(5)}|${sight.elevationClicks}|${sight.windageClicks}|${sight.zeroedDistanceMeters}`;
    if (!force && key === this.lastKey) return;
    this.lastKey = key;

    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    this.svg.innerHTML = '';

    const cx = w * 0.5;
    const cy = h * 0.5;
    const tanHalfFov = Math.tan(vFovRad * 0.5);

    const milToPx = (mils: number): number =>
      (h * 0.5) * (Math.tan(mils * MIL_TO_RAD) / tanHalfFov);

    const style = sight.profile.reticleStyle;

    if (style === 'MIL_HASH_TREE' || style === 'MIL_CROSSHAIR') {
      this.drawScopeMask(w, h, cx, cy);
      this.drawMilReticle(w, h, cx, cy, milToPx, style === 'MIL_HASH_TREE');
    } else if (style === 'RED_DOT') {
      this.drawRedDot(cx, cy, milToPx);
    } else {
      this.drawIrons(w, h, cx, cy, milToPx);
    }

    // Subtle optic readout at top-center of reticle
    const elevMil = (sight.elevationClicks * CLICK_MIL).toFixed(1);
    const windMil = (sight.windageClicks * CLICK_MIL).toFixed(1);
    const info =
      sight.profile.zeroingMode === 'ANGULAR_MIL'
        ? `${sight.profile.displayName}  ${sight.currentZoom.toFixed(1)}x  |  E ${sight.elevationClicks >= 0 ? '+' : ''}${elevMil}  W ${sight.windageClicks >= 0 ? '+' : ''}${windMil} MIL`
        : `${sight.profile.displayName}  ${sight.currentZoom.toFixed(1)}x  |  Zero ${sight.zeroedDistanceMeters} m`;

    const badge = this.el('text', {
      x: cx,
      y: Math.max(22, cy - Math.min(w, h) * 0.44),
      fill: 'rgba(148, 163, 184, 0.92)',
      'font-size': '11',
      'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
      'text-anchor': 'middle',
    });
    badge.textContent = info;
    this.svg.appendChild(badge);
  }

  private drawScopeMask(w: number, h: number, cx: number, cy: number): void {
    const r = Math.min(w, h) * 0.46;
    const path = this.el('path', {
      d: `M 0 0 H ${w} V ${h} H 0 Z M ${cx} ${cy - r} A ${r} ${r} 0 1 0 ${cx} ${cy + r} A ${r} ${r} 0 1 0 ${cx} ${cy - r} Z`,
      fill: 'rgba(2, 6, 23, 0.72)',
      'fill-rule': 'evenodd',
    });
    this.svg.appendChild(path);

    const ring = this.el('circle', {
      cx,
      cy,
      r,
      fill: 'none',
      stroke: 'rgba(148, 163, 184, 0.35)',
      'stroke-width': '2',
    });
    this.svg.appendChild(ring);
  }

  private drawMilReticle(
    w: number,
    h: number,
    cx: number,
    cy: number,
    milToPx: (m: number) => number,
    withTree: boolean
  ): void {
    const r = Math.min(w, h) * 0.455;
    const g = this.el('g', {
      stroke: '#0f172a',
      'stroke-width': '1.25',
      'stroke-linecap': 'round',
    });

    // Main horizontal & vertical stadia lines
    g.appendChild(this.el('line', { x1: cx - r, y1: cy, x2: cx + r, y2: cy }));
    g.appendChild(this.el('line', { x1: cx, y1: cy - r, x2: cx, y2: cy + r }));

    // Determine visible MIL range
    const pxPer1Mil = milToPx(1);
    const maxMils = Math.min(20, Math.ceil(r / Math.max(2, pxPer1Mil)));
    const showHalfMils = pxPer1Mil >= 10;

    for (let m = 1; m <= maxMils; m++) {
      const px = milToPx(m);
      if (px > r - 4) break;
      const isMajor = m % 2 === 0;
      const tickLen = isMajor ? 8 : 5;

      // Horizontal ticks (+/- X)
      g.appendChild(this.el('line', { x1: cx + px, y1: cy - tickLen, x2: cx + px, y2: cy + tickLen }));
      g.appendChild(this.el('line', { x1: cx - px, y1: cy - tickLen, x2: cx - px, y2: cy + tickLen }));

      // Vertical ticks (+/- Y)
      g.appendChild(this.el('line', { x1: cx - tickLen, y1: cy + px, x2: cx + tickLen, y2: cy + px }));
      g.appendChild(this.el('line', { x1: cx - tickLen, y1: cy - px, x2: cx + tickLen, y2: cy - px }));

      // Numeric labels on even MILs when spaced enough
      if (isMajor && pxPer1Mil >= 7) {
        const labelR = this.el('text', {
          x: cx + px,
          y: cy - 11,
          fill: '#0f172a',
          stroke: 'rgba(255,255,255,0.7)',
          'stroke-width': '0.35',
          'font-size': '9',
          'font-family': 'ui-monospace, monospace',
          'text-anchor': 'middle',
        });
        labelR.textContent = String(m);
        g.appendChild(labelR);

        const labelDown = this.el('text', {
          x: cx + 13,
          y: cy + px + 3,
          fill: '#0f172a',
          stroke: 'rgba(255,255,255,0.7)',
          'stroke-width': '0.35',
          'font-size': '9',
          'font-family': 'ui-monospace, monospace',
          'text-anchor': 'start',
        });
        labelDown.textContent = String(m);
        g.appendChild(labelDown);
      }

      // Half-MIL subtensions
      if (showHalfMils) {
        const halfPx = milToPx(m - 0.5);
        if (halfPx < r - 4) {
          g.appendChild(this.el('line', { x1: cx + halfPx, y1: cy - 3, x2: cx + halfPx, y2: cy + 3 }));
          g.appendChild(this.el('line', { x1: cx - halfPx, y1: cy - 3, x2: cx - halfPx, y2: cy + 3 }));
          g.appendChild(this.el('line', { x1: cx - 3, y1: cy + halfPx, x2: cx + 3, y2: cy + halfPx }));
          g.appendChild(this.el('line', { x1: cx - 3, y1: cy - halfPx, x2: cx + 3, y2: cy - halfPx }));
        }
      }

      // Christmas-tree windage holdover dots below center
      if (withTree && m <= 10 && pxPer1Mil >= 6) {
        const treeCols = Math.min(m, 6);
        for (let c = 1; c <= treeCols; c++) {
          const cxOff = milToPx(c);
          if (Math.hypot(cxOff, px) > r - 6) continue;
          g.appendChild(
            this.el('circle', {
              cx: cx + cxOff,
              cy: cy + px,
              r: '1.35',
              fill: '#0f172a',
              stroke: 'none',
            })
          );
          g.appendChild(
            this.el('circle', {
              cx: cx - cxOff,
              cy: cy + px,
              r: '1.35',
              fill: '#0f172a',
              stroke: 'none',
            })
          );
        }
      }
    }

    // Fine illuminated center dot
    g.appendChild(
      this.el('circle', {
        cx,
        cy,
        r: '1.8',
        fill: '#ef4444',
        stroke: 'none',
      })
    );

    this.svg.appendChild(g);
  }

  private drawRedDot(cx: number, cy: number, milToPx: (m: number) => number): void {
    const housingR = Math.max(48, milToPx(38));
    // Translucent reflex frame
    this.svg.appendChild(
      this.el('circle', {
        cx,
        cy,
        r: housingR,
        fill: 'none',
        stroke: 'rgba(30, 41, 59, 0.85)',
        'stroke-width': '6',
      })
    );
    // 2 MOA (~0.58 MIL) dot, minimum 2.5 px for visibility
    const dotR = Math.max(2.6, milToPx(0.29));
    this.svg.appendChild(
      this.el('circle', {
        cx,
        cy,
        r: dotR,
        fill: '#ef4444',
        opacity: '0.95',
      })
    );
  }

  private drawIrons(
    _w: number,
    h: number,
    cx: number,
    cy: number,
    milToPx: (m: number) => number
  ): void {
    const postW = Math.max(4, milToPx(1.2));
    // Front sight post rising up to exact center (cx, cy)
    this.svg.appendChild(
      this.el('rect', {
        x: cx - postW * 0.5,
        y: cy,
        width: postW,
        height: h * 0.28,
        fill: '#0f172a',
        stroke: 'rgba(255,255,255,0.45)',
        'stroke-width': '0.8',
      })
    );
    // Subtle rear notch ears
    const earGap = Math.max(12, postW * 2.5);
    this.svg.appendChild(
      this.el('line', {
        x1: cx - earGap - 28,
        y1: cy,
        x2: cx - earGap,
        y2: cy,
        stroke: '#0f172a',
        'stroke-width': '3',
      })
    );
    this.svg.appendChild(
      this.el('line', {
        x1: cx + earGap,
        y1: cy,
        x2: cx + earGap + 28,
        y2: cy,
        stroke: '#0f172a',
        'stroke-width': '3',
      })
    );
    // Tiny center tip dot
    this.svg.appendChild(
      this.el('circle', {
        cx,
        cy,
        r: '1.8',
        fill: '#f97316',
      })
    );
  }

  private el(tag: string, attrs: Record<string, string | number>): SVGElement {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    return node;
  }
}
