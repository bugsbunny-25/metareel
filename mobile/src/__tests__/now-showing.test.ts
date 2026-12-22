import { showActivity } from '@/nowshowing/activity';
import type { NowShowingProps } from '@/nowshowing/props';

const props = { title: 'Dune', logUrl: 'metareel:///log?id=1' } as NowShowingProps;
const staleDate = new Date(0);
const activity = (getState: () => 'active' | 'ended') => ({ getState, update: jest.fn(async () => {}), end: jest.fn(async () => {}) });

test('a running activity is updated, not started again', async () => {
  const live = activity(() => 'active');
  const start = jest.fn();
  await showActivity({ getInstances: () => [live], start }, props, staleDate);
  expect(live.update).toHaveBeenCalledWith(props, { staleDate });
  expect(start).not.toHaveBeenCalled();
});

test('ended and dropped activities are cleared and a new one starts', async () => {
  const ended = activity(() => 'ended');
  const gone = activity(() => {
    throw new Error('gone');
  });
  const start = jest.fn();
  await showActivity({ getInstances: () => [ended, gone], start }, props, staleDate);
  expect(ended.end).toHaveBeenCalledWith('immediate');
  expect(ended.update).not.toHaveBeenCalled();
  expect(gone.update).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledWith(props, { url: props.logUrl, staleDate });
});
