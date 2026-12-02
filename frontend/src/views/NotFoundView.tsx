import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldAlert, Home, Store, HelpCircle } from 'lucide-react';
import SEOHead from '../components/SEOHead';

export const NotFoundView: React.FC = () => {
  return (
    <div className="min-h-[80vh] bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center px-6 py-20 transition-colors">
      <SEOHead
        title="Page Not Found (404) | HendAxis Trust"
        description="The page you are looking for could not be found on HendAxis Trust."
        noIndex={true}
      />
      <div className="max-w-lg w-full text-center space-y-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 sm:p-10 shadow-sm">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-600 dark:text-amber-400">
          <ShieldAlert className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-extrabold uppercase tracking-widest text-blue-600 dark:text-blue-400">
            Error 404
          </p>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white">
            Page Not Found
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            The page or storefront you requested does not exist or may have been moved.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          <Link
            to="/"
            className="w-full sm:w-auto px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm rounded-xl transition flex items-center justify-center gap-2"
          >
            <Home className="w-4 h-4" />
            <span>Back to Home</span>
          </Link>
          <Link
            to="/shops"
            className="w-full sm:w-auto px-6 py-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-sm rounded-xl transition flex items-center justify-center gap-2"
          >
            <Store className="w-4 h-4" />
            <span>Verified Shops</span>
          </Link>
          <Link
            to="/help"
            className="w-full sm:w-auto px-6 py-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-sm rounded-xl transition flex items-center justify-center gap-2"
          >
            <HelpCircle className="w-4 h-4" />
            <span>Help Center</span>
          </Link>
        </div>
      </div>
    </div>
  );
};

export default NotFoundView;
