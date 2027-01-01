import { unsplashAlt } from './unsplash-alt';

describe('unsplashAlt', () => {
  it('takes the alt description, else the description', () => {
    expect(unsplashAlt({ alt_description: 'a red boat', description: 'Lake' })).toBe('a red boat');
    expect(unsplashAlt({ alt_description: null, description: 'Lake' })).toBe('Lake');
    expect(unsplashAlt({ alt_description: '', description: null })).toBeUndefined();
  });

  it('leaves out a text over 500 characters instead of cutting it', () => {
    const long = 'x'.repeat(501);
    expect(unsplashAlt({ alt_description: 'x'.repeat(500), description: 'Lake' })).toBe('x'.repeat(500));
    expect(unsplashAlt({ alt_description: long, description: 'Lake' })).toBe('Lake');
    expect(unsplashAlt({ alt_description: long, description: long })).toBeUndefined();
  });
});
