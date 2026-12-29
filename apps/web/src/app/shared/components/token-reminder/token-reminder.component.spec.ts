import { TestBed } from '@angular/core/testing';
import { TokenReminder } from '@shared/models/token-reminder.model';

import { TokenReminderComponent } from './token-reminder.component';

describe('TokenReminderComponent', () => {
  function render(reminder: TokenReminder): HTMLElement {
    const fixture = TestBed.createComponent(TokenReminderComponent);
    fixture.componentRef.setInput('reminder', reminder);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows the text alone when there is nothing to name', () => {
    const element = render({ title: 'Tokens keep working.', text: 'Mia could copy some.' });

    expect(element.textContent).toContain('Tokens keep working. Mia could copy some.');
    expect(element.querySelector('ul')).toBeNull();
  });

  it('names the tokens with their hints, how many more there are, and what to do', () => {
    const element = render({
      title: 'T',
      text: 'x',
      tokens: [{ id: '1', name: 'CI', hint: 'mgt_…aB3x' }],
      more: 4,
      hint: 'Regenerate them.',
    });

    const [token, more] = element.querySelectorAll('li');
    expect(token?.querySelector('span')?.textContent).toBe('CI');
    expect(token?.querySelector('code')?.textContent).toBe('mgt_…aB3x');
    expect(more?.textContent).toBe('and 4 more');
    expect(element.textContent).toContain('Regenerate them.');
  });
});
