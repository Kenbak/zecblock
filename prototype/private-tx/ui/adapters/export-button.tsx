import { useContext } from 'react';
import type { ComponentProps } from 'react';
import { ExportButton as SharedExportButton } from '../../../../components/ExportButton';
import { PrivateRecordContext } from '../private-record-context';

export function ExportButton(props: ComponentProps<typeof SharedExportButton>) {
  const record = useContext(PrivateRecordContext);
  // Explicit local exports retain the captured exact/null facts and snapshot,
  // rather than the public presentation transform's abbreviated numeric data.
  // The full-history export would ask the ordinary API, so it is not offered.
  return <SharedExportButton {...props} data={record ?? props.data} onExportHistory={undefined} />;
}
