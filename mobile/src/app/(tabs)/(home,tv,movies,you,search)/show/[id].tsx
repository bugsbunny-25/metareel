import { useLocalSearchParams } from 'expo-router';

import { ShowView } from '@/screens/ShowView';

export default function ShowScreen() {
  const { id, title, poster } = useLocalSearchParams<{ id: string; title?: string; poster?: string }>();
  return <ShowView id={id} initialTitle={title} initialPoster={poster} />;
}
