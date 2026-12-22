import { useLocalSearchParams } from 'expo-router';

import { TitleView } from '@/screens/TitleView';

export default function TitleScreen() {
  const { kind, id, title, poster, tag } = useLocalSearchParams<{ kind: string; id: string; title?: string; poster?: string; tag?: string }>();
  return <TitleView kind={kind} id={id} initialTitle={title} initialPoster={poster} sharedTag={tag} />;
}
