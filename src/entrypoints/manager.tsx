import { Manager } from '../ui/app';
import {
  GistSyncConflictsPage,
  isGistSyncConflictsPage,
} from '../ui/gist-sync-conflicts';
import { mount } from '../ui/mount';

mount(isGistSyncConflictsPage() ? <GistSyncConflictsPage /> : <Manager />);
