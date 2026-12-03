import { Centred } from './Centred'
import { FileTab } from './file/FileTab'
import { CommitTab } from './git/CommitTab'
import { DiffTab } from './git/DiffTab'
import { GitTab } from './git/GitTab'
import { NewTabPage } from './NewTabPage'
import { ProcessTab } from './process/ProcessTab'
import { TerminalTab } from './screen/TerminalTab'
import { SessionTab } from './session/SessionTab'
import type { Tab } from './tabs'

export function TabContent({ tab }: { tab: Tab }) {
  const data = tab.data
  switch (data.kind) {
    case 'empty':
      return <NewTabPage tab={tab} />
    case 'session':
      return <SessionTab tab={tab} pointer={{ agent: data.agent, agentSessionId: data.agentSessionId }} />
    case 'file':
      return <FileTab tab={tab} data={data} />
    case 'terminal':
      return <TerminalTab tab={tab} />
    case 'process':
      return <ProcessTab processId={data.processId} command={data.command} cwd={data.cwd} task={data.task} />
    case 'git':
      return <GitTab />
    case 'diff':
      return <DiffTab path={data.path} staged={data.staged} from={data.from} commit={data.commit} />
    case 'commit':
      return <CommitTab hash={data.hash} />
    default:
      return <Centred>This version can't show “{(data as { kind: string }).kind}” tabs.</Centred>
  }
}
