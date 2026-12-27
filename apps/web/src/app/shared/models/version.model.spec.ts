import { releaseOf, shortVersion } from './version.model';

describe('releaseOf', () => {
  it('drops what a pre-release or a test image adds', () => {
    expect(releaseOf('5.0.0')).toBe('5.0.0');
    expect(releaseOf('5.0.0-dev.20261217160258')).toBe('5.0.0');
    expect(releaseOf('5.1.0-rc.1')).toBe('5.1.0');
  });
});

describe('shortVersion', () => {
  it('is the version itself for a release', () => {
    expect(shortVersion('5.0.0')).toBe('5.0.0');
  });

  it('names the kind of a test image without its date', () => {
    expect(shortVersion('5.0.0-dev.20261217160258')).toBe('5.0.0 (dev)');
    expect(shortVersion('5.0.0-edge.20261217160258')).toBe('5.0.0 (edge)');
  });

  it('keeps the number of a pre-release', () => {
    expect(shortVersion('5.1.0-rc.1')).toBe('5.1.0 (rc.1)');
  });
});
