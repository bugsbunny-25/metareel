import { useLocalSearchParams } from 'expo-router';

import { ShowView } from '@/screens/ShowView';

export default function ShowScreen() {
  const { id, title, poster, tag } = useLocalSearchParams<{ id: string; title?: string; poster?: string; tag?: string }>();
  return <ShowView id={id} initialTitle={title} initialPoster={poster} sharedTag={tag} />;
}
