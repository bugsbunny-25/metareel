import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { localDay } from '@/data/collections';

/** Today (YYYY-MM-DD here), kept right past midnight and after the app was in the background. */
export function useToday(): string {
  const [day, setDay] = useState(() => localDay());
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(t);
      const now = new Date();
      setDay(localDay(now));
      t = setTimeout(update, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 50);
    };
    update();
    const sub = AppState.addEventListener('change', (state) => state === 'active' && update());
    return () => {
      clearTimeout(t);
      sub.remove();
    };
  }, []);
  return day;
}
