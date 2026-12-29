import { useState } from 'react';
import { Box, Button, Chip, IconButton, Menu, MenuItem, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { Cloud, X } from 'lucide-react';
import { errorMessage } from '../../shared/format';
import { listDriveFiles } from './drive';
import type { DriveFile, DriveKind, DriveListing } from './drive';

/** @brief Choose one file from the connected AttendIQ Drive folder. */
export function DriveFileBox({
  title,
  kind,
  link,
  file,
  onChange,
}: {
  title: string;
  kind: DriveKind;
  link: string;
  file?: DriveFile;
  onChange: (file?: DriveFile) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [files, setFiles] = useState<DriveListing[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const browse = async (button: HTMLElement) => {
    setBusy(true);
    setMessage('');
    try {
      const usable = (await listDriveFiles(link)).filter((item) =>
        kind === 'attendance' ? item.sheet || /\.txt$/i.test(item.name) : !item.live,
      );
      setFiles(usable);
      if (usable.length) setAnchor(button);
      else setMessage('No suitable file is in the AttendIQ folder.');
    } catch (reason) {
      setMessage(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box>
      <Stack
        direction="row"
        sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}
      >
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {title}
        </Typography>
        <Chip label="Google Drive" size="small" sx={{ height: 21 }} />
      </Stack>
      <Box
        sx={{
          border: '1px dashed',
          borderColor: file ? 'primary.main' : 'divider',
          bgcolor: (theme) => alpha(theme.palette.primary.main, file ? 0.06 : 0.018),
          borderRadius: 2.5,
          p: 2.5,
          minHeight: 205,
          position: 'relative',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {file && (
          <IconButton
            aria-label={`Clear ${title} from Google Drive`}
            size="small"
            onClick={() => onChange(undefined)}
            sx={{ position: 'absolute', right: 5, top: 5 }}
          >
            <X size={14} />
          </IconButton>
        )}
        <Box sx={{ color: 'primary.main', mb: 1.5 }}>
          <Cloud size={26} />
        </Box>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere', fontWeight: 600 }}>
          {file?.name || 'Choose from your AttendIQ folder'}
        </Typography>
        <Typography
          variant="caption"
          role={message ? 'alert' : undefined}
          sx={{ mt: 0.5, color: message ? 'error.main' : 'text.secondary' }}
        >
          {message ||
            (!link
              ? 'Connect Google Drive above first'
              : file
                ? 'Latest version loads automatically'
                : 'Remembered for next time')}
        </Typography>
        <Button
          size="small"
          disabled={!link || busy}
          aria-label={`${title}: choose from Google Drive`}
          onClick={(event) => void browse(event.currentTarget)}
          sx={{ mt: 1 }}
        >
          {busy ? 'Opening…' : file ? 'Change file' : 'Open Google Drive'}
        </Button>
        <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
          {files.map((item) => (
            <MenuItem
              key={item.id}
              selected={item.id === file?.id}
              onClick={() => {
                onChange({ id: item.id, name: item.name });
                setAnchor(null);
              }}
            >
              {item.name}
            </MenuItem>
          ))}
        </Menu>
      </Box>
    </Box>
  );
}
