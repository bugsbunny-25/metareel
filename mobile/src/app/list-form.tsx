import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { Button } from '@/components/Button';
import { Field } from '@/components/Field';
import { Text } from '@/components/Text';
import { createList, listError, updateList } from '@/data/lists';
import { useList } from '@/data/queries';
import { SheetPage } from '@/layout/SheetPage';
import { useTheme } from '@/theme';

/** A new list (only its name), or with ?id= an old one's name and note. */
export default function ListForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const list = useList(id ? Number(id) : NaN).data?.list;
  const { colors } = useTheme();
  const [name, setName] = useState(list?.name ?? '');
  const [note, setNote] = useState(list?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      if (id) {
        await updateList(Number(id), { name: name.trim(), note: note.trim() });
        router.back();
      } else {
        const made = await createList(name.trim());
        router.back();
        router.push({ pathname: '/list/[id]', params: { id: String(made.id) } });
      }
    } catch (e) {
      setBusy(false);
      setError(listError(e));
    }
  };
  return (
    <SheetPage title={id ? 'Edit name and note' : 'New list'}>
      <Field label="Name" value={name} onChangeText={setName} maxLength={100} autoFocus placeholder="Bank holiday films" returnKeyType={id ? 'next' : 'done'} onSubmitEditing={() => (id ? undefined : void save())} />
      {id ? <Field label="Note" value={note} onChangeText={setNote} maxLength={1000} multiline placeholder="Optional" style={{ minHeight: 96, paddingTop: 12, textAlignVertical: 'top' }} /> : null}
      {error ? (
        <Text style={{ color: colors.deltaDown }} accessibilityLiveRegion="polite">
          ! {error}
        </Text>
      ) : null}
      <Button title={id ? 'Save' : 'Make list'} busy={busy} disabled={!name.trim()} onPress={() => void save()} />
    </SheetPage>
  );
}
