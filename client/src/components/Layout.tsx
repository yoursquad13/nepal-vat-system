import { useState, useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  ShoppingCart,
  PlusCircle,
  FileClock,
  ShieldCheck,
  Building2,
  CreditCard,
  Boxes,
  Package,
  FileBarChart,
  Users,
  Settings,
  Search,
  LogOut,
  Menu,
  X,
  Clock,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getNowNpt } from '../utils/nepaliDate';
import { GlobalSearchModal } from './GlobalSearchModal';

export function Layout() {
  const { user, settings, isAdmin, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [currentTimeNpt, setCurrentTimeNpt] = useState(() => getNowNpt());
  const location = useLocation();

  // Update live NPT clock every second, aligned to the wall-clock second boundary
  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | undefined;
    const delayMs = 1000 - (Date.now() % 1000);
    const timeoutId = setTimeout(() => {
      setCurrentTimeNpt(getNowNpt());
      intervalId = setInterval(() => {
        setCurrentTimeNpt(getNowNpt());
      }, 1000);
    }, delayMs);
    return () => {
      clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
    };
  }, []);

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  // Global Cmd+K / Ctrl+K keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const navItemClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 px-3 min-h-[40px] rounded-xl text-[13px] font-medium transition-colors ${
      isActive
        ? 'bg-slate-900 text-white font-semibold'
        : 'text-slate-600 hover:text-slate-950 hover:bg-slate-100'
    }`;

  const bottomNavClass = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center justify-center gap-0.5 flex-1 min-h-[48px] text-[10px] font-medium transition-colors ${
      isActive ? 'text-emerald-700 font-semibold' : 'text-slate-500'
    }`;

  const companyTitle = settings?.company_name || 'VAT Ledger';

  return (
    <div className="min-h-screen bg-slate-50/70 flex flex-col md:flex-row text-slate-900">
      {/* Desktop & Tablet Sidebar (Clean Minimalist Light Surface) */}
      <aside className="no-print hidden md:flex flex-col w-60 bg-white border-r border-slate-200/80 shrink-0 select-none">
        {/* Brand Header */}
        <div className="h-15 flex items-center gap-2.5 px-4 border-b border-slate-100">
          <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center font-bold text-sm shrink-0">
            V
          </div>
          <span className="text-sm font-semibold truncate text-slate-900 tracking-tight">
            {companyTitle}
          </span>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          <div className="space-y-0.5">
            <NavLink to="/" end className={navItemClass}>
              <LayoutDashboard className="w-4 h-4 shrink-0" />
              <span>Dashboard</span>
            </NavLink>

            <NavLink to="/purchases" end className={navItemClass}>
              <ShoppingCart className="w-4 h-4 shrink-0" />
              <span>Purchases</span>
            </NavLink>

            <NavLink to="/purchases/new" className={navItemClass}>
              <PlusCircle className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>Add Purchase</span>
            </NavLink>

            <NavLink to="/vat-pending" className={navItemClass}>
              <FileClock className="w-4 h-4 shrink-0" />
              <span>VAT Bills</span>
            </NavLink>
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-0.5">
            <NavLink to="/vendors" className={navItemClass}>
              <Building2 className="w-4 h-4 shrink-0" />
              <span>Vendors</span>
            </NavLink>

            <NavLink to="/inventory" className={navItemClass}>
              <Boxes className="w-4 h-4 shrink-0" />
              <span>Inventory</span>
            </NavLink>

            <NavLink to="/products" className={navItemClass}>
              <Package className="w-4 h-4 shrink-0" />
              <span>Products</span>
            </NavLink>

            <NavLink to="/reports" className={navItemClass}>
              <FileBarChart className="w-4 h-4 shrink-0" />
              <span>Reports</span>
            </NavLink>
          </div>

          {isAdmin && (
            <div className="pt-4 border-t border-slate-100 space-y-0.5">
              <NavLink to="/admin/review" className={navItemClass}>
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Review</span>
              </NavLink>

              <NavLink to="/payments" className={navItemClass}>
                <CreditCard className="w-4 h-4 shrink-0" />
                <span>Payments</span>
              </NavLink>

              <NavLink to="/admin/users" className={navItemClass}>
                <Users className="w-4 h-4 shrink-0" />
                <span>Users</span>
              </NavLink>

              <NavLink to="/admin/settings" className={navItemClass}>
                <Settings className="w-4 h-4 shrink-0" />
                <span>Settings</span>
              </NavLink>
            </div>
          )}
        </nav>

        {/* User Footer */}
        <div className="p-3 border-t border-slate-100">
          <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200/70">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">
                {user?.fullName || 'User'}
              </p>
              <p className="text-[11px] text-slate-500 truncate font-mono">
                {user?.role}
              </p>
            </div>

            <button
              type="button"
              onClick={logout}
              className="w-9 h-9 flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
              title="Sign Out"
              aria-label="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs animate-fade-in"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-white text-slate-900 flex flex-col h-full shadow-2xl z-10 animate-slide-up">
            <div className="h-15 flex items-center justify-between px-4 border-b border-slate-100 pt-[env(safe-area-inset-top)]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-slate-900 flex items-center justify-center font-bold text-white text-sm shrink-0">
                  V
                </div>
                <span className="font-semibold text-sm truncate">{companyTitle}</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="w-10 h-10 flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-xl"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-4">
              <div className="space-y-0.5">
                <NavLink to="/" end className={navItemClass}>
                  <LayoutDashboard className="w-4 h-4" />
                  <span>Dashboard</span>
                </NavLink>
                <NavLink to="/purchases" end className={navItemClass}>
                  <ShoppingCart className="w-4 h-4" />
                  <span>Purchases</span>
                </NavLink>
                <NavLink to="/purchases/new" className={navItemClass}>
                  <PlusCircle className="w-4 h-4 text-emerald-600" />
                  <span>Add Purchase</span>
                </NavLink>
                <NavLink to="/vat-pending" className={navItemClass}>
                  <FileClock className="w-4 h-4" />
                  <span>VAT Bills</span>
                </NavLink>
                <NavLink to="/vendors" className={navItemClass}>
                  <Building2 className="w-4 h-4" />
                  <span>Vendors</span>
                </NavLink>
                <NavLink to="/inventory" className={navItemClass}>
                  <Boxes className="w-4 h-4" />
                  <span>Inventory</span>
                </NavLink>
                <NavLink to="/products" className={navItemClass}>
                  <Package className="w-4 h-4" />
                  <span>Products</span>
                </NavLink>
                <NavLink to="/reports" className={navItemClass}>
                  <FileBarChart className="w-4 h-4" />
                  <span>Reports</span>
                </NavLink>
              </div>

              {isAdmin && (
                <div className="pt-3 border-t border-slate-100 space-y-0.5">
                  <NavLink to="/admin/review" className={navItemClass}>
                    <ShieldCheck className="w-4 h-4" />
                    <span>Review</span>
                  </NavLink>
                  <NavLink to="/payments" className={navItemClass}>
                    <CreditCard className="w-4 h-4" />
                    <span>Payments</span>
                  </NavLink>
                  <NavLink to="/admin/users" className={navItemClass}>
                    <Users className="w-4 h-4" />
                    <span>Users</span>
                  </NavLink>
                  <NavLink to="/admin/settings" className={navItemClass}>
                    <Settings className="w-4 h-4" />
                    <span>Settings</span>
                  </NavLink>
                </div>
              )}
            </nav>

            <div className="p-3 border-t border-slate-100 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 truncate">{user?.fullName}</p>
                <p className="text-[11px] text-slate-500 font-mono">{user?.role}</p>
              </div>
              <button
                type="button"
                onClick={logout}
                className="w-10 h-10 flex items-center justify-center text-rose-600 hover:bg-rose-50 rounded-xl"
                aria-label="Sign Out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area + Sticky Top Header */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print sticky top-0 z-30 min-h-[60px] pt-[env(safe-area-inset-top)] bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden w-10 h-10 -ml-1 flex items-center justify-center text-slate-600 hover:text-slate-900 rounded-xl hover:bg-slate-100"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
              <span className="font-semibold text-slate-900 truncate max-w-[160px] sm:max-w-[220px]">
                {companyTitle}
              </span>
              <span className="hidden sm:inline text-slate-300">/</span>
              <span className="hidden sm:inline font-mono text-slate-500">
                FY {currentTimeNpt.fiscalYear}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Live BS Date & NPT Clock */}
            <div className="hidden lg:flex items-center gap-2 px-3 h-9 bg-slate-50 border border-slate-200/80 rounded-xl text-xs tabular-nums text-slate-700">
              <Clock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="font-medium text-slate-900">{currentTimeNpt.dateBs} BS</span>
              <span className="text-slate-300">|</span>
              <span className="text-slate-500 font-mono">{currentTimeNpt.timeNpt}</span>
            </div>

            {/* Quick Search Trigger */}
            <button
              type="button"
              onClick={() => setSearchModalOpen(true)}
              className="flex items-center justify-center gap-2 min-w-[40px] h-10 sm:h-9 px-2.5 sm:px-3 text-xs text-slate-500 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200/80 rounded-xl cursor-pointer"
              aria-label="Search records"
            >
              <Search className="w-4 h-4 text-slate-400" />
              <span className="hidden sm:inline">Search</span>
              <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-slate-400 bg-white rounded border border-slate-200">
                ⌘K
              </kbd>
            </button>

            {/* User Avatar */}
            <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-slate-200/80">
              <div className="w-8 h-8 rounded-full bg-slate-900 text-white flex items-center justify-center font-semibold text-xs uppercase">
                {user?.fullName?.charAt(0) || 'U'}
              </div>
              <div className="text-left">
                <p className="text-xs font-semibold text-slate-900 leading-tight">
                  {user?.fullName}
                </p>
                <p className="text-[10px] font-mono text-slate-500">{user?.role}</p>
              </div>
            </div>
          </div>
        </header>

        {/* Page Content Body */}
        <main className="flex-1 p-3 sm:p-6 lg:p-8 pb-24 md:pb-8 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>

      {/* Native Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Navigation"
        className="no-print md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 px-2 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] flex items-center justify-around"
      >
        <NavLink to="/" end className={bottomNavClass}>
          <LayoutDashboard className="w-5 h-5" />
          <span>Home</span>
        </NavLink>

        <NavLink to="/purchases" end className={bottomNavClass}>
          <ShoppingCart className="w-5 h-5" />
          <span>Purchases</span>
        </NavLink>

        <NavLink
          to="/purchases/new"
          className="flex flex-col items-center justify-center flex-1 min-h-[48px]"
        >
          <span className="w-11 h-11 -mt-4 rounded-2xl bg-slate-900 text-white shadow-md flex items-center justify-center">
            <PlusCircle className="w-5 h-5 text-emerald-400" />
          </span>
        </NavLink>

        <NavLink to="/vat-pending" className={bottomNavClass}>
          <FileClock className="w-5 h-5" />
          <span>VAT Bills</span>
        </NavLink>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 flex-1 min-h-[48px] text-[10px] font-medium text-slate-500"
        >
          <Menu className="w-5 h-5" />
          <span>More</span>
        </button>
      </nav>

      {/* Global Search Modal */}
      <GlobalSearchModal
        isOpen={searchModalOpen}
        onClose={() => setSearchModalOpen(false)}
      />
    </div>
  );
}
