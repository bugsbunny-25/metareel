import { useLocalSearchParams } from 'expo-router';

import { ListView } from '@/screens/ListView';

/** One of your lists. */
export default function ListScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ListView key={id} id={Number(id)} />;
}
