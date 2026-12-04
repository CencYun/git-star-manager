import { AiChatPage } from '../ui/ai-chat';
import { CandidateProjectsPage } from '../ui/project-candidates';
import { mount } from '../ui/mount';

mount(
  new URLSearchParams(location.search).has('candidates') ? (
    <CandidateProjectsPage />
  ) : (
    <AiChatPage />
  ),
);
