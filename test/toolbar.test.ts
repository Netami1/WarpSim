import { readFileSync } from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { afterEach, expect, it, vi } from 'vitest';
import { overlayButton, OVERLAY_KEY } from '../src/ui/overlay';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const header = new DOMParser().parseFromString(html.match(/<header[\s\S]*?<\/header>/)![0], 'text/html');

it('keeps project navigation as links with an accessible source mark last', () => {
  const links = Array.from(header.getElementsByTagName('a'));
  expect(links.map(a => a.getAttribute('href'))).toEqual([
    'https://github.com/Netami1/WarpSim/releases',
    'https://github.com/Netami1/WarpSim/issues/new?template=print-result.yml',
    'https://ko-fi.com/netami1',
    'https://github.com/Netami1/WarpSim',
  ]);
  const source = links.at(-1)!;
  expect(source.getAttribute('aria-label')).toMatch(/source.*GitHub/i);
  expect(source.getAttribute('title')).toBeTruthy();
  expect(source.getElementsByTagName('svg')[0].getAttribute('aria-hidden')).toBe('true');
  expect(source.getAttribute('rel')).toContain('noopener');
});

afterEach(() => vi.unstubAllGlobals());

it.each(['legend', 'view-controls'])('starts %s collapsed on phones and honors a saved expansion', id => {
  vi.stubGlobal('window', { innerWidth: 390 });
  const getItem = vi.fn().mockReturnValue(null);
  vi.stubGlobal('localStorage', { getItem });
  expect(overlayButton(id, 'panel')).toContain('aria-expanded="false"');
  expect(getItem).toHaveBeenCalledWith(OVERLAY_KEY);
  getItem.mockReturnValue(JSON.stringify({ [id]: false }));
  const button = overlayButton(id, 'panel');
  expect(button).toContain('aria-expanded="true"');
  expect(button).toContain('aria-label="Minimize the panel"');
});
