const base = { fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

export const IconLogo = ({ size = 14 }: { size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" {...base} stroke="#07080d" strokeWidth={2.4}>
    <circle cx="12" cy="5" r="2.5" /><circle cx="5" cy="18" r="2.5" /><circle cx="19" cy="18" r="2.5" />
    <path d="M12 7.5v4M12 11.5l-5 4.5M12 11.5l5 4.5" />
  </svg>
);
export const IconPlus = () => (<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" {...base}><path d="M12 5v14M5 12h14" /></svg>);
export const IconArrow = () => (<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" {...base} strokeWidth={2.3}><path d="M5 12h14M13 6l6 6-6 6" /></svg>);
export const IconStop = () => (<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="3" /></svg>);
export const IconGear = () => (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" {...base}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" />
  </svg>
);
export const IconTrash = () => (<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" {...base}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>);
export const IconChat = () => (<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" {...base}><path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.4A8 8 0 1121 12z" /></svg>);
export const IconTeam = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" {...base}>
    <circle cx="12" cy="5" r="2.4" /><circle cx="5" cy="18" r="2.4" /><circle cx="19" cy="18" r="2.4" />
    <path d="M12 7.4v4M12 11.4l-5 4.4M12 11.4l5 4.4" />
  </svg>
);
export const IconBrain = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" {...base}>
    <path d="M9 4a3 3 0 00-3 3 3 3 0 00-2 5 3 3 0 002 5 3 3 0 006 1V5a2 2 0 00-3-1zM15 4a3 3 0 013 3 3 3 0 012 5 3 3 0 01-2 5 3 3 0 01-6 1" />
  </svg>
);
export const IconMin =() => (<svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor" /></svg>);
export const IconMax = () => (<svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" /></svg>);
export const IconClose = () => (<svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" /></svg>);
