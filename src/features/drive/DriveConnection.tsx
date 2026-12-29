import { useState } from 'react';
import { Alert, Button, Stack, TextField } from '@mui/material';
import { errorMessage } from '../../shared/format';
import { listDriveFiles } from './drive';
import type { DriveSettings } from './drive';

/** @brief Connect the AttendIQ Drive folder once, or disconnect it. */
export function DriveConnection({
  settings,
  onChange,
}: {
  settings: DriveSettings;
  onChange: (settings: DriveSettings) => void;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    setBusy(true);
    setError('');
    try {
      const link = draft.trim();
      const live = (await listDriveFiles(link)).find((file) => file.live);
      onChange({ link, attendance: live && { id: live.id, name: live.name } });
      setDraft('');
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };
  if (settings.link)
    return (
      <Alert
        severity="success"
        sx={{ mb: 2 }}
        action={
          <Button color="inherit" size="small" onClick={() => onChange({ link: '' })}>
            Disconnect
          </Button>
        }
      >
        Google Drive connected. Chosen files reload automatically, and reports are saved in AttendIQ
        Report.
      </Alert>
    );
  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      spacing={1.5}
      sx={{ alignItems: 'flex-start', mb: 2 }}
    >
      <TextField
        label="Google Drive link"
        type="password"
        autoComplete="off"
        size="small"
        fullWidth
        value={draft}
        error={!!error}
        helperText={error || 'Paste once. This private link is remembered in this browser only.'}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          if (draft.trim() && !busy) void connect();
        }}
      />
      <Button variant="outlined" disabled={!draft.trim() || busy} onClick={() => void connect()}>
        {busy ? 'Connecting…' : 'Connect'}
      </Button>
    </Stack>
  );
}
