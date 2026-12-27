import { useEffect, useState } from 'react';
import { AssetsView } from './components/AssetsView.tsx';
import { DirectorView } from './components/DirectorView.tsx';
import { ExportView } from './components/ExportView.tsx';
import { Header } from './components/Header.tsx';
import { TimelineStudioView } from './components/TimelineStudioView.tsx';
import { FAMILY_VIDEO_ASSETS, FAMILY_VIDEO_EDL } from './data/familyVideoProject.ts';
import { SAMPLE_EDL, SAMPLE_PROJECT_ASSETS } from './data/sampleProject.ts';
import type {
  EditDecisionList,
  ProjectAssets,
  SystemCapabilities,
  WorkspaceTab,
} from './shared/types.ts';

import { safeFetchJson } from './utils/safeFetchJson.ts';

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('timeline');
  const [assets, setAssets] = useState<ProjectAssets>(FAMILY_VIDEO_ASSETS);
  const [edl, setEdl] = useState<EditDecisionList>(FAMILY_VIDEO_EDL);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);

  useEffect(() => {
    let mounted = true;
    safeFetchJson<SystemCapabilities>('/api/system/capabilities')
      .then((result) => {
        if (mounted && result.ok && result.data) {
          setCapabilities(result.data);
        }
      })
      .catch(() => {
        // Leave capabilities null on static/offline hosting
      });
    return () => {
      mounted = false;
    };
  }, []);

  function handleResetSample() {
    if (assets.projectName === FAMILY_VIDEO_ASSETS.projectName) {
      setAssets(SAMPLE_PROJECT_ASSETS);
      setEdl(SAMPLE_EDL);
    } else {
      setAssets(FAMILY_VIDEO_ASSETS);
      setEdl(FAMILY_VIDEO_EDL);
    }
  }

  return (
    <div className="min-h-screen bg-[#0E1013] text-[#F0F2F5] flex flex-col">
      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onExportClick={() => setActiveTab('export')}
      />

      <main className="flex-1">
        {activeTab === 'assets' && (
          <AssetsView
            assets={assets}
            onUpdateAssets={setAssets}
            onResetSample={handleResetSample}
            onProceedToDirector={() => setActiveTab('director')}
          />
        )}
        {activeTab === 'director' && (
          <DirectorView
            assets={assets}
            edl={edl}
            capabilities={capabilities}
            onEdlChange={setEdl}
            onOpenTimeline={() => setActiveTab('timeline')}
          />
        )}
        {activeTab === 'timeline' && (
          <TimelineStudioView
            assets={assets}
            edl={edl}
            onEdlChange={setEdl}
          />
        )}
        {activeTab === 'export' && (
          <ExportView
            assets={assets}
            edl={edl}
            capabilities={capabilities}
          />
        )}
      </main>
    </div>
  );
}
