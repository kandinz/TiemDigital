import { describe, expect, it } from 'vitest';
import { validateAndNormalizeSvg } from '../workers/lib/svg.ts';

function toBytes(input: string): Uint8Array {
  return new TextEncoder().encode(input);
}

function toText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

describe('SVG validation and normalization', () => {
  it('injects xmlns on minimal SVG without namespace', () => {
    const res = validateAndNormalizeSvg(toBytes('<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>'));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(toText(res.bytes)).toContain('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">');
    }
  });

  it('supports self-closing root <svg/>', () => {
    const res = validateAndNormalizeSvg(toBytes('<svg/>'));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(toText(res.bytes)).toBe('<svg xmlns="http://www.w3.org/2000/svg"/>');
    }
  });

  it('accepts Illustrator/Figma style exports and strips safe DOCTYPE while normalizing namespaces', () => {
    const svg = `\uFEFF<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<!-- Brand mark -->
<svg id="Layer_1" data-name="Layer 1" viewBox="0 0 64 64" data-note="a > b">
  <defs>
    <style><![CDATA[.cls-1{fill:url(#g1);}]]></style>
    <linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#06b6d4"/>
      <stop offset="100%" stop-color="#7c3aed"/>
    </linearGradient>
    <g id="icon"><rect class="cls-1" width="64" height="64" rx="12"/></g>
  </defs>
  <use xlink:href="#icon"/>
  <image width="16" height="16" href="data:image/png;base64,iVBORw0KGgo="/>
</svg>`;
    const res = validateAndNormalizeSvg(toBytes(svg));
    expect(res.ok).toBe(true);
    if (res.ok) {
      const out = toText(res.bytes);
      expect(out).not.toContain('<!DOCTYPE');
      expect(out).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(out).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
      expect(out).toContain('data-name="Layer 1"');
      expect(out).toContain('fill:url(#g1)');
    }
  });

  it.each([
    ['empty bytes', new Uint8Array()],
    ['invalid UTF-8', new Uint8Array([0xff, 0xfe, 0x00])],
    ['NUL byte', toBytes('<svg xmlns="http://www.w3.org/2000/svg">\u0000</svg>')],
    ['non-SVG root', toBytes('<html><body>hi</body></html>')],
    ['trailing content', toBytes('<svg xmlns="http://www.w3.org/2000/svg"></svg><script>1</script>')],
    ['trailing text', toBytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>junk')],
    ['script element', toBytes('<svg><script>alert(1)</script></svg>')],
    ['namespaced script element', toBytes('<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:script>alert(1)</svg:script></svg:svg>')],
    ['foreignObject element', toBytes('<svg><foreignObject><div>x</div></foreignObject></svg>')],
    ['iframe element', toBytes('<svg><iframe src="https://evil.com"></iframe></svg>')],
    ['onload handler', toBytes('<svg onload="alert(1)"></svg>')],
    ['unquoted onmouseover', toBytes('<svg onmouseover=alert(1)></svg>')],
    ['javascript href', toBytes('<svg><a href="javascript:alert(1)"><rect width="1" height="1"/></a></svg>')],
    ['entity-obfuscated javascript xlink:href', toBytes('<svg><use xlink:href="&#x6a;avascript:alert(1)"/></svg>')],
    ['tab-obfuscated javascript href', toBytes('<svg><a href="java&#x09;script:alert(1)"></a></svg>')],
    ['external use href', toBytes('<svg><use href="https://evil.com/a.svg#x"/></svg>')],
    ['svg data URI in image', toBytes('<svg><image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="/></svg>')],
    ['set attributeName onbegin', toBytes('<svg><set attributeName="onbegin" to="alert(1)"/></svg>')],
    ['animate attributeName href', toBytes('<svg><animate attributeName="href" values="javascript:alert(1)"/></svg>')],
    ['animate values external url', toBytes('<svg><animate attributeName="fill" values="url(https://evil.com/a.svg)"/></svg>')],
    ['CSS @import', toBytes('<svg><style>@import url("https://evil.com/x.css");</style></svg>')],
    ['CSS expression', toBytes('<svg><rect style="width:expression(alert(1))"/></svg>')],
    ['CSS escaped url', toBytes('<svg><style>.a{fill:\\75rl(https://evil.com/x)}</style></svg>')],
    ['DOCTYPE with internal entity subset', toBytes('<!DOCTYPE svg [<!ENTITY xxe "x">]><svg>&xxe;</svg>')],
    ['xml-stylesheet PI', toBytes('<?xml-stylesheet type="text/xsl" href="evil.xsl"?><svg></svg>')],
  ])('rejects unsafe SVG: %s', (_label, payload) => {
    const res = validateAndNormalizeSvg(payload);
    expect(res.ok).toBe(false);
  });
});
