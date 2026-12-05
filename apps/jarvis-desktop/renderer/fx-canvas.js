/* Живой движок фоновых эффектов Nox (HTML5 Canvas, 60fps, адаптация ко всем 32 темам).
 * Управляется атрибутом html[data-fx] (stars, waves, snow, rain, pattern, moon, dawn, drift, grid).
 * Уважает prefers-reduced-motion, html[data-animations="off"], html[data-motion="off"] и скрытие вкладки. */
(() => {
  'use strict';

  const SUPPORTED = new Set(['stars', 'waves', 'snow', 'rain', 'pattern', 'moon', 'dawn', 'drift', 'grid']);

  function parseCssColor(raw, fallback) {
    const s = String(raw || '').trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) {
      return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
    }
    if (/^#[0-9a-f]{3}$/i.test(s)) {
      return [
        parseInt(s[1] + s[1], 16),
        parseInt(s[2] + s[2], 16),
        parseInt(s[3] + s[3], 16),
      ];
    }
    const m = s.match(/rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i);
    if (m) return [Math.round(Number(m[1])), Math.round(Number(m[2])), Math.round(Number(m[3]))];
    return fallback;
  }

  function rgba(rgb, a) {
    return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
  }

  function mixRgb(a, b, t) {
    return [
      Math.round(a[0] + (b[0] - a[0]) * t),
      Math.round(a[1] + (b[1] - a[1]) * t),
      Math.round(a[2] + (b[2] - a[2]) * t),
    ];
  }

  // Детерминированный ГПСЧ (Mulberry32) — статичный кадр при reduce-motion всегда аккуратный и сбалансированный.
  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function initFxCanvas() {
    const host = document.querySelector('.theme-fx');
    if (!host) return;
    if (host.querySelector('.theme-fx-canvas')) return;

    const canvas = document.createElement('canvas');
    canvas.className = 'theme-fx-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    host.append(canvas);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceQuery = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : { matches: false, addEventListener() {} };

    let w = 0;
    let h = 0;
    let dpr = 1;
    let currentFx = '';
    let rafId = 0;
    let lastTs = 0;
    let elapsed = 0;
    let windowBlurred = false;
    let palette = {
      isLight: false,
      hue: [111, 212, 255],
      text: [232, 238, 250],
      warn: [242, 180, 104],
      bg: [11, 20, 41],
    };

    // Генераторы состояния для каждого эффекта
    let stars = [];
    let shooting = null;
    let nextShootAt = 3.5;
    let flakes = [];
    let drops = [];
    let ripples = [];
    let motes = [];
    let embers = [];

    function readPalette() {
      const cs = getComputedStyle(document.documentElement);
      const isLight = cs.colorScheme === 'light';
      const bg = parseCssColor(cs.getPropertyValue('--bg'), isLight ? [246, 247, 250] : [11, 20, 41]);
      const text = parseCssColor(cs.getPropertyValue('--text'), isLight ? [20, 26, 38] : [232, 238, 250]);
      const hue = parseCssColor(cs.getPropertyValue('--hue'), isLight ? [37, 89, 232] : [111, 212, 255]);
      const warn = parseCssColor(cs.getPropertyValue('--warn'), isLight ? [196, 114, 24] : [242, 180, 104]);
      palette = { isLight, bg, text, hue, warn };
    }

    function seedParticles() {
      const rand = mulberry32(20261120);
      stars = Array.from({ length: 155 }, () => {
        const layer = rand() < 0.58 ? 0 : (rand() < 0.85 ? 1 : 2);
        return {
          x: rand(),
          y: rand(),
          r: layer === 0 ? 0.65 + rand() * 0.65 : (layer === 1 ? 1.1 + rand() * 0.85 : 1.7 + rand() * 1.0),
          vx: (layer + 1) * 0.0014 * (0.6 + rand() * 0.8),
          vy: (layer + 1) * 0.0005 * (rand() - 0.5),
          phase: rand() * Math.PI * 2,
          speed: 0.7 + rand() * 2.1,
          tint: rand() < 0.28 ? 'hue' : (rand() < 0.42 ? 'warn' : 'text'),
          cross: layer === 2 && rand() < 0.45,
        };
      });
      shooting = null;
      nextShootAt = 2.6 + rand() * 3.8;

      flakes = Array.from({ length: 92 }, () => {
        const depth = rand();
        return {
          x: rand(),
          y: rand(),
          r: 1.0 + depth * 3.1,
          vy: 0.022 + depth * 0.055,
          vx: (rand() - 0.35) * 0.015,
          swayAmp: 0.008 + rand() * 0.022,
          swayFreq: 0.55 + rand() * 1.15,
          phase: rand() * Math.PI * 2,
          alpha: 0.22 + depth * 0.48,
        };
      });

      drops = Array.from({ length: 115 }, () => {
        const depth = rand();
        return {
          x: rand(),
          y: rand(),
          len: 14 + depth * 28,
          vy: 0.46 + depth * 0.52,
          vx: -0.065 - depth * 0.045,
          alpha: 0.14 + depth * 0.28,
          width: 0.7 + depth * 0.75,
        };
      });
      ripples = [];

      motes = Array.from({ length: 40 }, () => ({
        x: rand(),
        y: rand(),
        r: 1.1 + rand() * 2.4,
        vx: (rand() - 0.5) * 0.008,
        vy: -0.004 - rand() * 0.009,
        phase: rand() * Math.PI * 2,
      }));

      embers = Array.from({ length: 54 }, () => ({
        x: rand(),
        y: 0.35 + rand() * 0.7,
        r: 1.0 + rand() * 2.8,
        vy: 0.016 + rand() * 0.036,
        sway: 0.01 + rand() * 0.024,
        phase: rand() * Math.PI * 2,
        warm: rand() < 0.65,
      }));
    }

    function resize() {
      w = Math.max(1, window.innerWidth || 1200);
      h = Math.max(1, window.innerHeight || 720);
      dpr = Math.min(1.5, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function isMotionAllowed() {
      if (reduceQuery && reduceQuery.matches) return false;
      const ds = document.documentElement.dataset;
      if (ds.animations === 'off' || ds.motion === 'off') return false;
      if (document.hidden || windowBlurred) return false;
      return true;
    }

    // ── 1. Узоры: живые топографические изолинии (в духе IMG_6473.mp4) ──
    function drawTopo(t) {
      const { isLight, text, hue } = palette;
      // Мягкое атмосферное свечение за линиями
      const g = ctx.createRadialGradient(w * 0.5, h * 0.46, 0, w * 0.5, h * 0.46, Math.max(w, h) * 0.65);
      g.addColorStop(0, rgba(hue, isLight ? 0.06 : 0.09));
      g.addColorStop(1, rgba(hue, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      const cols = Math.max(32, Math.min(72, Math.round(w / 26)));
      const rows = Math.max(22, Math.min(44, Math.round(h / 24)));
      const cw = w / cols;
      const ch = h / rows;

      const field = new Float32Array((cols + 1) * (rows + 1));
      const p1 = t * 0.19;
      const p2 = t * 0.13;
      const p3 = t * 0.11;
      const scaleX = Math.max(4.6, w / 250);
      const scaleY = Math.max(3.4, h / 215);
      const cx = scaleX * 0.5;
      const cy = scaleY * 0.5;

      for (let j = 0; j <= rows; j += 1) {
        const ny = (j / rows) * scaleY;
        const rowOff = j * (cols + 1);
        for (let i = 0; i <= cols; i += 1) {
          const nx = (i / cols) * scaleX;
          const v =
            Math.sin(nx * 1.15 + p1) * Math.cos(ny * 1.1 - p2) * 0.48
            + Math.sin((nx * 0.72 - ny * 0.88) + p3) * 0.34
            + Math.cos(Math.hypot(nx - cx + Math.sin(p3) * 0.4, ny - cy + Math.cos(p2) * 0.35) * 1.45 - p1 * 0.65) * 0.42
            + Math.sin(nx * 2.1 + ny * 1.3 - p2 * 1.4) * 0.16;
          field[rowOff + i] = v;
        }
      }

      const levels = 11;
      const baseAlpha = isLight ? 0.11 : 0.135;
      const accentAlpha = isLight ? 0.2 : 0.24;
      const lineInk = mixRgb(text, hue, 0.35);

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (let lv = 0; lv < levels; lv += 1) {
        const iso = -0.95 + (lv / (levels - 1)) * 1.9;
        const isMajor = lv % 3 === 1;
        ctx.beginPath();
        ctx.lineWidth = isMajor ? 1.25 : 0.85;
        ctx.strokeStyle = isMajor ? rgba(hue, accentAlpha) : rgba(lineInk, baseAlpha);

        for (let j = 0; j < rows; j += 1) {
          const y0 = j * ch;
          const y1 = y0 + ch;
          const r0 = j * (cols + 1);
          const r1 = r0 + (cols + 1);
          for (let i = 0; i < cols; i += 1) {
            const v00 = field[r0 + i];
            const v10 = field[r0 + i + 1];
            const v11 = field[r1 + i + 1];
            const v01 = field[r1 + i];

            let mask = 0;
            if (v00 >= iso) mask |= 1;
            if (v10 >= iso) mask |= 2;
            if (v11 >= iso) mask |= 4;
            if (v01 >= iso) mask |= 8;
            if (mask === 0 || mask === 15) continue;

            const x0 = i * cw;
            const x1 = x0 + cw;
            const lerp = (a, b) => {
              const d = b - a;
              return Math.abs(d) < 1e-5 ? 0.5 : Math.max(0, Math.min(1, (iso - a) / d));
            };
            const topX = x0 + lerp(v00, v10) * cw;
            const rightY = y0 + lerp(v10, v11) * ch;
            const botX = x0 + lerp(v01, v11) * cw;
            const leftY = y0 + lerp(v00, v01) * ch;

            const seg = (ax, ay, bx, by) => {
              ctx.moveTo(ax, ay);
              ctx.lineTo(bx, by);
            };
            switch (mask) {
              case 1: case 14: seg(x0, leftY, topX, y0); break;
              case 2: case 13: seg(topX, y0, x1, rightY); break;
              case 3: case 12: seg(x0, leftY, x1, rightY); break;
              case 4: case 11: seg(x1, rightY, botX, y1); break;
              case 5: seg(x0, leftY, botX, y1); seg(topX, y0, x1, rightY); break;
              case 6: case 9: seg(topX, y0, botX, y1); break;
              case 7: case 8: seg(x0, leftY, botX, y1); break;
              case 10: seg(x0, leftY, topX, y0); seg(x1, rightY, botX, y1); break;
              default: break;
            }
          }
        }
        ctx.stroke();
      }
    }

    // ── 2. Звёзды: мерцающий космос, параллакс и редкие метеоры ────
    function drawStars(t, dt) {
      const { isLight, text, hue, warn } = palette;
      const g1 = ctx.createRadialGradient(w * 0.22, h * 0.2, 0, w * 0.22, h * 0.2, Math.max(w, h) * 0.52);
      g1.addColorStop(0, rgba(hue, isLight ? 0.07 : 0.11));
      g1.addColorStop(1, rgba(hue, 0));
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, w, h);

      const g2 = ctx.createRadialGradient(w * 0.82, h * 0.78, 0, w * 0.82, h * 0.78, Math.max(w, h) * 0.45);
      g2.addColorStop(0, rgba(warn, isLight ? 0.04 : 0.065));
      g2.addColorStop(1, rgba(warn, 0));
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, w, h);

      for (const s of stars) {
        if (dt > 0) {
          s.x = (s.x + s.vx * dt + 1) % 1;
          s.y = (s.y + s.vy * dt + 1) % 1;
        }
        const tw = 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
        const col = s.tint === 'hue' ? hue : (s.tint === 'warn' ? warn : text);
        const px = s.x * w;
        const py = s.y * h;
        const alpha = (isLight ? 0.42 : 0.78) * tw;

        if (s.r > 1.5) {
          const halo = ctx.createRadialGradient(px, py, 0, px, py, s.r * 4.2);
          halo.addColorStop(0, rgba(col, alpha * 0.55));
          halo.addColorStop(1, rgba(col, 0));
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(px, py, s.r * 4.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = rgba(col, alpha);
        ctx.beginPath();
        ctx.arc(px, py, s.r, 0, Math.PI * 2);
        ctx.fill();

        if (s.cross && tw > 0.72) {
          ctx.strokeStyle = rgba(col, alpha * 0.48);
          ctx.lineWidth = 0.75;
          const arm = s.r * 4.2;
          ctx.beginPath();
          ctx.moveTo(px - arm, py);
          ctx.lineTo(px + arm, py);
          ctx.moveTo(px, py - arm);
          ctx.lineTo(px, py + arm);
          ctx.stroke();
        }
      }

      if (dt > 0) {
        if (!shooting && t >= nextShootAt) {
          shooting = {
            x: w * (0.25 + Math.random() * 0.65),
            y: h * (0.06 + Math.random() * 0.34),
            vx: -380 - Math.random() * 240,
            vy: 145 + Math.random() * 115,
            age: 0,
            life: 0.75 + Math.random() * 0.35,
          };
          nextShootAt = t + 4.5 + Math.random() * 6.5;
        }
        if (shooting) {
          shooting.age += dt;
          shooting.x += shooting.vx * dt;
          shooting.y += shooting.vy * dt;
          const prog = shooting.age / shooting.life;
          if (prog >= 1) {
            shooting = null;
          } else {
            const fade = Math.sin(prog * Math.PI);
            const tailX = shooting.x - shooting.vx * 0.16;
            const tailY = shooting.y - shooting.vy * 0.16;
            const sg = ctx.createLinearGradient(shooting.x, shooting.y, tailX, tailY);
            sg.addColorStop(0, rgba(text, (isLight ? 0.55 : 0.9) * fade));
            sg.addColorStop(0.35, rgba(hue, (isLight ? 0.35 : 0.6) * fade));
            sg.addColorStop(1, rgba(hue, 0));
            ctx.strokeStyle = sg;
            ctx.lineWidth = 1.8;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(shooting.x, shooting.y);
            ctx.lineTo(tailX, tailY);
            ctx.stroke();
          }
        }
      }
    }

    // ── 3. Волны: текучие слои шёлка / океана ──────────────────────
    function drawWaves(t) {
      const { isLight, hue, text } = palette;
      const count = 6;
      const stepX = Math.max(12, Math.round(w / 70));
      for (let k = 0; k < count; k += 1) {
        const baseY = h * (0.34 + k * 0.115);
        const amp1 = 16 + k * 6;
        const amp2 = 8 + (count - k) * 2.5;
        const freq1 = (0.0028 + k * 0.00045);
        const freq2 = (0.0052 + k * 0.0007);
        const spd1 = (0.48 + k * 0.11) * (k % 2 === 0 ? 1 : -0.82);
        const spd2 = -0.35 - k * 0.09;
        const col = mixRgb(hue, text, k / (count + 2));

        ctx.beginPath();
        for (let x = 0; x <= w + stepX; x += stepX) {
          const y = baseY
            + Math.sin(x * freq1 + t * spd1 + k * 1.1) * amp1
            + Math.cos(x * freq2 + t * spd2 + k * 0.7) * amp2;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        ctx.strokeStyle = rgba(col, (isLight ? 0.16 : 0.24) + (k / count) * 0.08);
        ctx.lineWidth = 1.2 + (k % 2) * 0.5;
        ctx.stroke();

        ctx.lineTo(w + stepX, h + 10);
        ctx.lineTo(0, h + 10);
        ctx.closePath();
        const fillG = ctx.createLinearGradient(0, baseY - amp1, 0, h);
        fillG.addColorStop(0, rgba(col, isLight ? 0.042 : 0.062));
        fillG.addColorStop(0.5, rgba(col, isLight ? 0.014 : 0.02));
        fillG.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = fillG;
        ctx.fill();
      }
    }

    // ── 4. Снег: многослойный реалистичный снегопад ────────────────
    function drawSnow(t, dt) {
      const { isLight, text, hue } = palette;
      const baseCol = isLight ? mixRgb(hue, text, 0.45) : text;
      const wind = Math.sin(t * 0.28) * 0.012;
      for (const f of flakes) {
        if (dt > 0) {
          f.y += f.vy * dt;
          f.x += (f.vx + wind + Math.sin(t * f.swayFreq + f.phase) * f.swayAmp) * dt;
          if (f.y > 1.04) { f.y = -0.04; f.x = (f.x + 1) % 1; }
          if (f.x < -0.04) f.x = 1.04;
          if (f.x > 1.04) f.x = -0.04;
        }
        const px = f.x * w;
        const py = f.y * h;
        const a = f.alpha * (isLight ? 0.62 : 0.9);
        const rad = ctx.createRadialGradient(px, py, 0, px, py, f.r * 2.2);
        rad.addColorStop(0, rgba(baseCol, a));
        rad.addColorStop(0.55, rgba(baseCol, a * 0.45));
        rad.addColorStop(1, rgba(baseCol, 0));
        ctx.fillStyle = rad;
        ctx.beginPath();
        ctx.arc(px, py, f.r * 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ── 5. Дождь: наклонные струи, дымка и мелкая рябь снизу ───────
    function drawRain(t, dt) {
      const { isLight, hue, text } = palette;
      const col = mixRgb(hue, text, isLight ? 0.35 : 0.62);

      // Лёгкая влажная дымка внизу
      const mist = ctx.createLinearGradient(0, h * 0.72, 0, h);
      mist.addColorStop(0, rgba(hue, 0));
      mist.addColorStop(1, rgba(hue, isLight ? 0.06 : 0.08));
      ctx.fillStyle = mist;
      ctx.fillRect(0, h * 0.72, w, h * 0.28);

      ctx.lineCap = 'round';
      for (const d of drops) {
        if (dt > 0) {
          d.x += d.vx * dt;
          d.y += d.vy * dt;
          if (d.y > 1.06) {
            if (ripples.length < 18 && Math.random() < 0.16) {
              ripples.push({ x: d.x * w, y: h * (0.86 + Math.random() * 0.12), r: 1, max: 14 + Math.random() * 18, a: 0.36 });
            }
            d.y = -0.08 - Math.random() * 0.12;
            d.x = Math.random() * 1.15;
          }
          if (d.x < -0.1) d.x += 1.2;
        }
        const x1 = d.x * w;
        const y1 = d.y * h;
        const dx = d.vx * d.len * 1.4;
        const dy = d.vy * d.len * 1.4;
        const g = ctx.createLinearGradient(x1, y1, x1 - dx, y1 - dy);
        g.addColorStop(0, rgba(col, d.alpha * (isLight ? 0.8 : 1)));
        g.addColorStop(1, rgba(col, 0));
        ctx.strokeStyle = g;
        ctx.lineWidth = d.width;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 - dx, y1 - dy);
        ctx.stroke();
      }

      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        const rp = ripples[i];
        if (dt > 0) {
          rp.r += dt * 28;
          rp.a = 0.34 * (1 - rp.r / rp.max);
        }
        if (rp.r >= rp.max || rp.a <= 0.01) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.strokeStyle = rgba(col, rp.a * (isLight ? 0.7 : 0.9));
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.28, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // ── 6. Лунный свет: объёмный ореол, облачная дымка и пылинки ───
    function drawMoon(t, dt) {
      const { isLight, text, hue } = palette;
      const mx = w * 0.8 + Math.sin(t * 0.14) * 18;
      const my = h * 0.18 + Math.cos(t * 0.11) * 10;
      const moonCol = mixRgb(text, hue, 0.28);

      const halo = ctx.createRadialGradient(mx, my, 0, mx, my, Math.max(w, h) * 0.62);
      halo.addColorStop(0, rgba(moonCol, isLight ? 0.16 : 0.22));
      halo.addColorStop(0.22, rgba(hue, isLight ? 0.08 : 0.11));
      halo.addColorStop(0.58, rgba(hue, isLight ? 0.025 : 0.035));
      halo.addColorStop(1, rgba(hue, 0));
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, w, h);

      // Плывущие ночные облачные слои
      for (let i = 0; i < 5; i += 1) {
        const cx = ((w * (0.15 + i * 0.24) + t * (10 + i * 4)) % (w * 1.45)) - w * 0.22;
        const cy = h * (0.14 + (i % 3) * 0.15) + Math.sin(t * 0.22 + i) * 14;
        const rx = w * (0.24 + (i % 2) * 0.12);
        const ry = h * 0.095;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, ry / rx);
        const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
        cg.addColorStop(0, rgba(moonCol, isLight ? 0.065 : 0.085));
        cg.addColorStop(1, rgba(moonCol, 0));
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      for (const m of motes) {
        if (dt > 0) {
          m.x = (m.x + m.vx * dt + 1) % 1;
          m.y = (m.y + m.vy * dt + 1) % 1;
        }
        const pulse = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * 1.2 + m.phase));
        ctx.fillStyle = rgba(moonCol, (isLight ? 0.22 : 0.36) * pulse);
        ctx.beginPath();
        ctx.arc(m.x * w, m.y * h, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ── 7. Зарево: тёплое дыхание горизонта и всплывающие искры ────
    function drawDawn(t, dt) {
      const { isLight, warn, hue } = palette;
      const pulse = 0.88 + 0.12 * Math.sin(t * 0.42);
      const gx = w * (0.5 + Math.sin(t * 0.15) * 0.1);
      const gy = h * 1.04;
      const r = Math.max(w, h) * 0.78;
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r);
      g.addColorStop(0, rgba(warn, (isLight ? 0.18 : 0.26) * pulse));
      g.addColorStop(0.38, rgba(mixRgb(warn, hue, 0.4), (isLight ? 0.09 : 0.12) * pulse));
      g.addColorStop(0.75, rgba(hue, (isLight ? 0.025 : 0.04) * pulse));
      g.addColorStop(1, rgba(hue, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      for (const e of embers) {
        if (dt > 0) {
          e.y -= e.vy * dt;
          e.x += Math.sin(t * 0.9 + e.phase) * e.sway * dt;
          if (e.y < 0.08) {
            e.y = 1.04;
            e.x = (e.x + 0.37) % 1;
          }
        }
        const edgeFade = Math.min(1, (e.y - 0.08) * 3.5) * Math.min(1, (1.06 - e.y) * 4);
        const col = e.warm ? warn : hue;
        const px = e.x * w;
        const py = e.y * h;
        const rad = ctx.createRadialGradient(px, py, 0, px, py, e.r * 3.2);
        rad.addColorStop(0, rgba(col, (isLight ? 0.35 : 0.52) * edgeFade));
        rad.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = rad;
        ctx.beginPath();
        ctx.arc(px, py, e.r * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ── 8. Перелив: живая жидкая сетка градиентных облаков ─────────
    function drawDrift(t) {
      const { isLight, hue, warn, text } = palette;
      const c1 = hue;
      const c2 = mixRgb(hue, warn, 0.55);
      const c3 = mixRgb(hue, text, 0.35);
      const blobs = [
        { cx: 0.25 + Math.sin(t * 0.21) * 0.16, cy: 0.3 + Math.cos(t * 0.17) * 0.15, r: 0.48, col: c1, a: isLight ? 0.14 : 0.2 },
        { cx: 0.76 + Math.cos(t * 0.18 + 1.2) * 0.15, cy: 0.28 + Math.sin(t * 0.23) * 0.14, r: 0.44, col: c2, a: isLight ? 0.11 : 0.16 },
        { cx: 0.52 + Math.sin(t * 0.16 + 2.4) * 0.2, cy: 0.75 + Math.cos(t * 0.2 + 0.8) * 0.13, r: 0.52, col: c3, a: isLight ? 0.1 : 0.14 },
        { cx: 0.18 + Math.cos(t * 0.14 + 3.8) * 0.12, cy: 0.78 + Math.sin(t * 0.19) * 0.12, r: 0.38, col: warn, a: isLight ? 0.07 : 0.1 },
      ];
      const maxD = Math.max(w, h);
      for (const b of blobs) {
        const px = b.cx * w;
        const py = b.cy * h;
        const rad = maxD * b.r;
        const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
        g.addColorStop(0, rgba(b.col, b.a));
        g.addColorStop(0.55, rgba(b.col, b.a * 0.36));
        g.addColorStop(1, rgba(b.col, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
    }

    // ── 9. Сетка: архитектурная сетка с мягким бегущим отблеском ───
    function drawGrid(t) {
      const { isLight, hue, text } = palette;
      const step = 44;
      const lineCol = mixRgb(text, hue, 0.35);
      ctx.strokeStyle = rgba(lineCol, isLight ? 0.07 : 0.08);
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = (step / 2); x < w; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = (step / 2); y < h; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      // Плавная волна света по узлам пересечений
      const waveX = (t * 140) % (w + h + 280) - 140;
      for (let x = (step / 2); x < w; x += step) {
        for (let y = (step / 2); y < h; y += step) {
          const diag = (x + y * 0.55);
          const dist = Math.abs(diag - waveX);
          const glow = Math.max(0, 1 - dist / 160);
          const alpha = (isLight ? 0.14 : 0.18) + glow * (isLight ? 0.36 : 0.52);
          ctx.fillStyle = glow > 0.15 ? rgba(hue, alpha) : rgba(lineCol, alpha);
          ctx.beginPath();
          ctx.arc(x, y, 1.15 + glow * 1.45, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    function renderFrame(t, dt) {
      ctx.clearRect(0, 0, w, h);
      switch (currentFx) {
        case 'pattern': drawTopo(t); break;
        case 'stars': drawStars(t, dt); break;
        case 'waves': drawWaves(t); break;
        case 'snow': drawSnow(t, dt); break;
        case 'rain': drawRain(t, dt); break;
        case 'moon': drawMoon(t, dt); break;
        case 'dawn': drawDawn(t, dt); break;
        case 'drift': drawDrift(t); break;
        case 'grid': drawGrid(t); break;
        default: break;
      }
    }

    function stopLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    function tick(ts) {
      rafId = 0;
      if (!SUPPORTED.has(currentFx) || !isMotionAllowed()) return;
      const dt = lastTs ? Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000)) : 0.016;
      lastTs = ts;
      elapsed += dt;
      renderFrame(elapsed, dt);
      rafId = requestAnimationFrame(tick);
    }

    function syncState() {
      const fx = document.documentElement.dataset.fx || '';
      currentFx = SUPPORTED.has(fx) ? fx : '';
      readPalette();

      if (!currentFx) {
        stopLoop();
        ctx.clearRect(0, 0, w, h);
        canvas.classList.remove('is-active');
        delete document.documentElement.dataset.fxCanvas;
        return;
      }

      if (w === 0 || h === 0) resize();
      canvas.classList.add('is-active');
      document.documentElement.dataset.fxCanvas = 'on';

      if (isMotionAllowed()) {
        if (!rafId) {
          lastTs = 0;
          rafId = requestAnimationFrame(tick);
        }
      } else {
        stopLoop();
        renderFrame(elapsed, 0);
      }
    }

    seedParticles();
    resize();
    syncState();

    const mo = new MutationObserver(() => syncState());
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-fx', 'data-theme', 'data-animations', 'data-motion', 'style'],
    });
    document.addEventListener('jarvis:themechange', syncState);
    document.addEventListener('visibilitychange', syncState);
    window.addEventListener('blur', () => { windowBlurred = true; syncState(); });
    window.addEventListener('focus', () => { windowBlurred = false; syncState(); });
    window.addEventListener('resize', () => {
      resize();
      if (currentFx && !rafId) renderFrame(elapsed, 0);
    });
    if (typeof reduceQuery.addEventListener === 'function') {
      reduceQuery.addEventListener('change', syncState);
    }

    window.NoxFxCanvas = {
      refresh: syncState,
      getActive: () => currentFx,
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initFxCanvas);
  } else {
    initFxCanvas();
  }
})();
