import { useState, useEffect } from 'react';
import { FlaskConical, X } from 'lucide-react';

const STORAGE_KEY = 'dismiss_site_testing_banner';

export default function TestingBanner() {
  const [dismissed, setDismissed] = useState(false);

  // Read sessionStorage after mount so SSR and initial client hydration always match
  useEffect(() => {
    if (typeof window !== 'undefined' && sessionStorage.getItem(STORAGE_KEY) === 'true') {
      setDismissed(true);
    }
  }, []);

  if (dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(STORAGE_KEY, 'true');
    }
  };

  return (
    <div
      role="status"
      className="bg-amber-500/15 dark:bg-amber-500/10 border-b border-amber-500/30 text-amber-950 dark:text-amber-200 px-4 py-2 text-xs sm:text-sm"
    >
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <FlaskConical className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <p className="font-medium truncate sm:whitespace-normal">
            <span className="font-extrabold">Testing Mode:</span> This site is currently under testing. Some features and listings may be for evaluation purposes.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss testing notice"
          className="p-1 rounded-lg hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 transition shrink-0 cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
