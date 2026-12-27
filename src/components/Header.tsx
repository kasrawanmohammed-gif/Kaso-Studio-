import type { WorkspaceTab } from '../shared/types.ts';

interface HeaderProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onExportClick: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'assets', label: 'Assets' },
  { id: 'director', label: 'Director' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'export', label: 'Export' },
];

export function Header({ activeTab, onSelectTab, onExportClick }: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-8 h-14 px-5 bg-[#12151A] border-b border-[#232832]">
      {/* Zone 1: Single wordmark element */}
      <button
        type="button"
        onClick={() => onSelectTab('timeline')}
        className="text-base font-semibold tracking-tight text-[#F0F2F5] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A43B]/60 rounded"
      >
        Kadr Studio
      </button>

      {/* Zone 2: Clean single-line navigation links */}
      <nav aria-label="Workspace views" className="flex items-center gap-6 overflow-x-auto no-scrollbar">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative py-4 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none ${
                isActive ? 'text-[#F0F2F5]' : 'text-[#8C96A6] hover:text-[#D5DBE5]'
              }`}
            >
              {item.label}
              {isActive && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E5A43B]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary action */}
      <div className="shrink-0">
        <button
          type="button"
          onClick={onExportClick}
          className="px-4 py-1.5 text-xs font-semibold text-[#111317] bg-[#E5A43B] hover:bg-[#EEB454] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A43B]/70"
        >
          Export MP4
        </button>
      </div>
    </header>
  );
}
