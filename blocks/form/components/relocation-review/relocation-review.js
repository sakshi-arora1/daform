import { subscribe } from '../../rules/index.js';

const INPUT_TYPES = new Set([
  'text-input', 'email', 'date-input', 'drop-down', 'tel', 'telephone-input',
]);

function createElement(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export default function decorate(element, fd, container, formId) {
  element.classList.add('relocation-review');
  element.replaceChildren(createElement('p', 'Preparing your application summary...'));

  subscribe(element, formId, (_, model) => {
    const formModel = model.form;
    const journey = formModel.items.find((item) => item.name === 'relocationJourney');
    const steps = journey.items.filter((item) => item.fieldType === 'panel');
    const groups = steps.filter((item) => item.name !== 'review');
    const summary = createElement('div', null, 'relocation-review-groups');
    const button = createElement('button', 'Complete demo', 'relocation-complete-button');
    button.type = 'button';
    const status = createElement('p', null, 'relocation-review-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    element.replaceChildren(summary, button, status);

    const render = () => {
      summary.replaceChildren();
      groups.forEach((group) => {
        const fields = group.items.filter((item) => INPUT_TYPES.has(item.fieldType));
        const completed = fields.filter((field) => field.value != null && field.value !== '').length;
        const details = createElement('details');
        const heading = createElement('summary');
        heading.append(
          createElement('span', group.label.value),
          createElement('span', `${completed} / ${fields.length} filled`, 'relocation-review-count'),
        );
        const list = createElement('dl');
        fields.forEach((field) => {
          const row = createElement('div');
          const hasValue = field.value != null && field.value !== '';
          row.append(
            createElement('dt', field.label.value),
            createElement(
              'dd',
              hasValue ? String(field.value) : 'Not provided',
              hasValue ? null : 'relocation-review-empty',
            ),
          );
          list.append(row);
        });
        details.append(heading, list);
        summary.append(details);
      });
    };

    const form = element.closest('form');
    const wizard = element.closest('.wizard');
    wizard.addEventListener('wizard:navigate', render);
    form.addEventListener('wallet:prefill', render);
    form.addEventListener('change', () => {
      status.textContent = '';
      requestAnimationFrame(render);
    });
    button.addEventListener('click', () => {
      formModel.validate();
      const fields = steps.flatMap((step) => step.items);
      const invalid = fields.find((field) => field.valid === false);
      if (invalid) {
        status.textContent = 'Please complete the required details and declaration. Use Back to revisit earlier steps.';
        return;
      }
      render();
      status.textContent = 'Demo complete. Your application has not been submitted or saved. You can still go back and edit your answers.';
    });
    render();
  });
}
