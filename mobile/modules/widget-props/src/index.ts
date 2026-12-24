import { requireOptionalNativeModule } from 'expo';

const native = requireOptionalNativeModule<{ read(widget: string): string | null }>('WidgetProps');

/** What an Android widget holds now, ticks made in it included; null when there is nothing (or on iOS). */
export function readWidgetProps(widget: string): unknown {
  const json = native?.read(widget);
  return json ? (JSON.parse(json) as unknown) : null;
}
