import { useLocalSearchParams } from 'expo-router';

import { TitleView } from '@/screens/TitleView';

export default function TitleScreen() {
  const { kind, id, title, poster } = useLocalSearchParams<{ kind: string; id: string; title?: string; poster?: string }>();
  return <TitleView kind={kind} id={id} initialTitle={title} initialPoster={poster} />;
}
