import { render, screen } from '@testing-library/react-native';

import { Field } from '@/components/Field';

test('an input is read with its caption, which is not read twice', async () => {
  await render(<Field label="Seat" value="H12" />);
  expect(screen.getByLabelText('Seat').props.value).toBe('H12');
  expect(screen.getByText('Seat', { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(true);
});
