// Draws mask shapes over the photo (SVG in normalized 0..100 coordinates).

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

function shape(o, cls) {
  const g = el("g", { class: cls });
  switch (o.kind) {
    case "region": {
      g.append(el("rect", { x: 0, y: 0, width: 100, height: o.y1 * 100, class: "fill" }));
      g.append(el("line", { x1: 0, y1: o.y1 * 100, x2: 100, y2: o.y1 * 100, class: "edge" }));
      break;
    }
    case "linear": {
      // Lightroom draws three lines: full effect, center, no effect.
      const dx = o.x1 - o.x0, dy = o.y1 - o.y0;
      const px = -dy, py = dx; // perpendicular direction
      const L = 3; // long enough to cross the frame
      for (const [t, c] of [[0, "edge strong"], [0.5, "edge mid"], [1, "edge"]]) {
        const cx = (o.x0 + dx * t) * 100, cy = (o.y0 + dy * t) * 100;
        g.append(el("line", { x1: cx - px * 100 * L, y1: cy - py * 100 * L, x2: cx + px * 100 * L, y2: cy + py * 100 * L, class: c }));
      }
      const id = `lg${Math.random().toString(36).slice(2, 8)}`;
      const defs = el("defs");
      const grad = el("linearGradient", { id, x1: o.x0 * 100, y1: o.y0 * 100, x2: o.x1 * 100, y2: o.y1 * 100, gradientUnits: "userSpaceOnUse" });
      grad.append(el("stop", { offset: "0", class: "stop-a" }), el("stop", { offset: "1", class: "stop-b" }));
      defs.append(grad);
      g.prepend(defs);
      g.append(el("rect", { x: 0, y: 0, width: 100, height: 100, fill: `url(#${id})`, class: "fill-grad" }));
      g.append(el("circle", { cx: (o.x0 + dx / 2) * 100, cy: (o.y0 + dy / 2) * 100, r: 1.2, class: "pin" }));
      break;
    }
    case "radial": {
      if (o.invert) {
        const id = `rm${Math.random().toString(36).slice(2, 8)}`;
        const defs = el("defs");
        const mask = el("mask", { id });
        mask.append(el("rect", { x: 0, y: 0, width: 100, height: 100, fill: "white" }), el("ellipse", { cx: o.cx * 100, cy: o.cy * 100, rx: o.rx * 100, ry: o.ry * 100, fill: "black" }));
        defs.append(mask);
        g.append(defs, el("rect", { x: 0, y: 0, width: 100, height: 100, mask: `url(#${id})`, class: "fill" }));
      } else {
        g.append(el("ellipse", { cx: o.cx * 100, cy: o.cy * 100, rx: o.rx * 100, ry: o.ry * 100, class: "fill" }));
      }
      g.append(el("ellipse", { cx: o.cx * 100, cy: o.cy * 100, rx: o.rx * 100, ry: o.ry * 100, class: "edge" }));
      g.append(el("circle", { cx: o.cx * 100, cy: o.cy * 100, r: 1.2, class: "pin" }));
      break;
    }
    case "box":
      g.append(el("rect", { x: o.x * 100, y: o.y * 100, width: o.w * 100, height: o.h * 100, rx: 2, class: "fill edge" }));
      break;
    case "boxes":
      if (o.invert) {
        const id = `bm${Math.random().toString(36).slice(2, 8)}`;
        const defs = el("defs"); const mask = el("mask", { id });
        mask.append(el("rect", { x: 0, y: 0, width: 100, height: 100, fill: "white" }));
        for (const b of o.boxes) mask.append(el("rect", { x: b.x * 100, y: b.y * 100, width: b.w * 100, height: b.h * 100, rx: 2, fill: "black" }));
        defs.append(mask);
        g.append(defs, el("rect", { x: 0, y: 0, width: 100, height: 100, mask: `url(#${id})`, class: "fill" }));
      } else {
        for (const b of o.boxes) g.append(el("rect", { x: b.x * 100, y: b.y * 100, width: b.w * 100, height: b.h * 100, rx: 2, class: "fill edge" }));
      }
      break;
    default: break;
  }
  return g;
}

/**
 * @param {SVGSVGElement} svg
 * @param {Array<{overlay:object, name:string}>} masks
 * @param {number|null} focus index to emphasize (others hidden), or null to show all faintly
 */
export function drawOverlays(svg, masks, focus = null) {
  svg.innerHTML = "";
  masks.forEach((m, i) => {
    if (!m.overlay) return;
    if (focus !== null && focus !== i) return;
    const g = shape(m.overlay, `ov ${focus === i ? "focus" : "all"}`);
    const lbl = labelPos(m.overlay);
    if (lbl) {
      const t = el("text", { x: lbl[0], y: lbl[1], class: "ov-label" });
      t.textContent = `${i + 1}`;
      g.append(t);
    }
    svg.append(g);
  });
}
function labelPos(o) {
  switch (o.kind) {
    case "region": return [3, Math.max(5, o.y1 * 100 - 3)];
    case "linear": return [(o.x0 + (o.x1 - o.x0) / 2) * 100 + 2, (o.y0 + (o.y1 - o.y0) / 2) * 100 - 2];
    case "radial": return [o.cx * 100 + 2, o.cy * 100 - 2];
    case "box": return [o.x * 100 + 1.5, o.y * 100 + 5];
    case "boxes": return o.boxes[0] ? [o.boxes[0].x * 100 + 1.5, o.boxes[0].y * 100 + 5] : null;
    default: return null;
  }
}
