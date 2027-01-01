import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Loader2,
  LogOut,
  Navigation,
  Package,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ActiveDeliveriesView } from './components/ActiveDeliveriesView';
import { ApplicationDetail } from './components/ApplicationDetail';
import { LiveRadarView } from './components/LiveRadarView';
import { OpsOverviewBar, type OpsTabKey } from './components/OpsOverviewBar';
import { PayoutsQueueView } from './components/PayoutsQueueView';
import { LoginView } from './components/LoginView';
import { ReadinessBadge, StatusBadge } from './components/StatusBadge';
import {
  ApiError,
  fetchAuthMe,
  fetchRiderDetail,
  fetchRiderSummary,
  fetchRiders,
  submitRiderReview,
} from './lib/api';
import { formatShortDate, formatVehicleClass } from './lib/format';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import type {
  AdminRiderApplication,
  AuthUser,
  ReviewPayload,
  RiderDetailResponse,
  RiderStatusFilter,
  RiderStatusSummary,
} from './types/admin';

const NAV_TABS = [
  { key: 'radar', label: 'Live Radar', subtitle: 'Live Fleet Tracking', Icon: Navigation },
  { key: 'deliveries', label: 'Active Deliveries', subtitle: 'Ongoing Dispatch Board', Icon: Package },
  { key: 'kyc', label: 'Rider KYC', subtitle: 'Rider KYC Approvals', Icon: ShieldCheck },
  { key: 'payouts', label: 'Payouts', subtitle: 'Finance & Payouts Queue', Icon: CreditCard },
] as const;

const STATUS_TABS: Array<{ key: RiderStatusFilter; label: string }> = [
  { key: 'UNDER_REVIEW', label: 'Under Review' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'SUSPENDED', label: 'Suspended' },
  { key: 'ALL', label: 'All' },
];

const PAGE_LIMIT = 20;

interface BannerState {
  tone: 'success' | 'error';
  message: string;
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [adminUser, setAdminUser] = useState<AuthUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [activeTab, setActiveTab] = useState('radar' as OpsTabKey);

  const [statusFilter, setStatusFilter] =
    useState<RiderStatusFilter>('UNDER_REVIEW');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);

  const [summary, setSummary] = useState<RiderStatusSummary | null>(null);
  const [items, setItems] = useState<AdminRiderApplication[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [queueError, setQueueError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RiderDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);

  const [banner, setBanner] = useState<BannerState | null>(null);

  const verifiedUserIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const detailReqRef = useRef(0);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!banner) return;
    const timer = window.setTimeout(() => setBanner(null), 5000);
    return () => window.clearTimeout(timer);
  }, [banner]);

  const clearAuthState = useCallback((message?: string | null) => {
    verifiedUserIdRef.current = null;
    setAccessToken(null);
    setAdminUser(null);
    setSummary(null);
    setItems([]);
    setSelectedId(null);
    setDetail(null);
    setMobileShowDetail(false);
    setAuthError(message ?? null);
  }, []);

  const verifyAdminSession = useCallback(
    async (token: string, expectedUserId: string) => {
      try {
        const { user } = await fetchAuthMe(token);
        if (String(user.role ?? '').toUpperCase() !== 'ADMIN') {
          await supabase.auth.signOut();
          clearAuthState(
            'Access denied. This console is restricted to Senddly administrator accounts.'
          );
          return false;
        }
        verifiedUserIdRef.current = expectedUserId;
        setAccessToken(token);
        setAdminUser(user);
        setAuthError(null);
        return true;
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to verify administrator privileges.';
        if (err instanceof ApiError && err.statusCode === 401) {
          await supabase.auth.signOut();
        }
        clearAuthState(msg);
        return false;
      }
    },
    [clearAuthState]
  );

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setBooting(false);
      return;
    }

    let mounted = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!mounted) return;
      if (data.session?.access_token && data.session.user?.id) {
        await verifyAdminSession(data.session.access_token, data.session.user.id);
      }
      if (mounted) setBooting(false);
    })();

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        if (!session?.access_token || !session.user?.id) {
          if (verifiedUserIdRef.current) {
            clearAuthState(null);
          }
          return;
        }
        if (verifiedUserIdRef.current === session.user.id) {
          setAccessToken(session.access_token);
        }
      }
    );

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [clearAuthState, verifyAdminSession]);

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof ApiError && err.statusCode === 401) {
        void supabase.auth.signOut();
        clearAuthState('Your session expired. Please sign in again.');
        return;
      }
      const message = err instanceof Error ? err.message : fallback;
      setBanner({ tone: 'error', message });
    },
    [clearAuthState]
  );

  const loadSummary = useCallback(
    async (token: string) => {
      try {
        const data = await fetchRiderSummary(token);
        setSummary(data);
      } catch (err) {
        handleApiError(err, 'Failed to load status counts.');
      }
    },
    [handleApiError]
  );

  const loadQueue = useCallback(
    async (token: string) => {
      setLoadingQueue(true);
      setQueueError(null);
      try {
        const data = await fetchRiders(token, {
          status: statusFilter,
          search: debouncedSearch,
          page,
          limit: PAGE_LIMIT,
        });
        setItems(data.items);
        setTotal(data.total);
        setTotalPages(data.totalPages);

        if (data.items.length === 0) {
          setSelectedId(null);
          setDetail(null);
        } else {
          const stillExists = data.items.some(
            (row) => row.riderProfileId === selectedIdRef.current
          );
          if (!stillExists) {
            setSelectedId(data.items[0].riderProfileId);
          }
        }
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Failed to load rider applications.';
        setQueueError(message);
        handleApiError(err, message);
      } finally {
        setLoadingQueue(false);
      }
    },
    [debouncedSearch, handleApiError, page, statusFilter]
  );

  const loadDetail = useCallback(
    async (token: string, riderProfileId: string) => {
      const reqId = detailReqRef.current + 1;
      detailReqRef.current = reqId;
      setLoadingDetail(true);
      try {
        const data = await fetchRiderDetail(token, riderProfileId);
        if (detailReqRef.current === reqId) {
          setDetail(data);
        }
      } catch (err) {
        if (detailReqRef.current === reqId) {
          handleApiError(err, 'Failed to load rider details.');
        }
      } finally {
        if (detailReqRef.current === reqId) {
          setLoadingDetail(false);
        }
      }
    },
    [handleApiError]
  );

  useEffect(() => {
    if (!accessToken || !adminUser) return;
    void loadSummary(accessToken);
  }, [accessToken, adminUser, loadSummary]);

  useEffect(() => {
    if (!accessToken || !adminUser) return;
    void loadQueue(accessToken);
  }, [accessToken, adminUser, loadQueue]);

  useEffect(() => {
    if (!accessToken || !adminUser || !selectedId) return;
    void loadDetail(accessToken, selectedId);
  }, [accessToken, adminUser, selectedId, loadDetail]);

  const handleLogin = async (email: string, password: string) => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error || !data.session?.access_token || !data.user?.id) {
        setAuthError(error?.message || 'Invalid email or password.');
        return;
      }
      await verifyAdminSession(data.session.access_token, data.user.id);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to sign in right now.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    clearAuthState(null);
  };

  const handleRefreshAll = () => {
    if (!accessToken) return;
    void loadSummary(accessToken);
    void loadQueue(accessToken);
    if (selectedId) {
      void loadDetail(accessToken, selectedId);
    }
  };

  const handleSubmitReview = async (
    payload: ReviewPayload
  ): Promise<boolean> => {
    if (!accessToken || !selectedId) return false;
    setSubmittingReview(true);
    try {
      const updated = await submitRiderReview(accessToken, selectedId, payload);
      setDetail(updated);
      setBanner({
        tone: 'success',
        message: `Updated ${updated.application.applicant.fullName} to ${updated.application.kycStatus.replace(
          '_',
          ' '
        )}.`,
      });
      void loadSummary(accessToken);
      void loadQueue(accessToken);
      return true;
    } catch (err) {
      handleApiError(err, 'Failed to save review decision.');
      return false;
    } finally {
      setSubmittingReview(false);
    }
  };

  const getTabCount = (key: RiderStatusFilter): number => {
    if (!summary) return 0;
    if (key === 'ALL') return summary.total;
    return summary.counts[key] ?? 0;
  };

  const activeNav = NAV_TABS.find((tab) => tab.key === activeTab) ?? NAV_TABS[0];

  if (booting) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center text-gray-500">
        <Loader2 className="w-6 h-6 animate-spin text-obsidian mb-3" />
        <p className="text-sm font-medium">Loading Senddly Admin...</p>
      </div>
    );
  }

  if (!adminUser || !accessToken) {
    return (
      <LoginView
        onSubmit={handleLogin}
        error={authError}
        isSubmitting={signingIn}
        configMissing={!isSupabaseConfigured}
      />
    );
  }

  return (
    <div className="min-h-screen bg-canvas flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-[1100] bg-white border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-obsidian text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-obsidian leading-tight truncate">
                Senddly Admin
              </p>
              <p className="text-xs text-gray-500 truncate">
                {activeNav.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="hidden md:block text-right">
              <p className="text-xs font-semibold text-obsidian leading-tight">
                {adminUser.full_name || 'Administrator'}
              </p>
              <p className="text-[11px] text-gray-500">{adminUser.email}</p>
            </div>

            {activeTab === 'kyc' ? (
              <button
                type="button"
                onClick={handleRefreshAll}
                disabled={loadingQueue}
                className="h-9 px-3 rounded-lg border border-gray-300 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingQueue ? 'animate-spin' : ''}`}
                />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="h-9 px-3 rounded-lg border border-gray-300 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 inline-flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
        <nav
          aria-label="Operations sections"
          className="border-t border-gray-100 bg-white"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center gap-1 overflow-x-auto py-2">
            {NAV_TABS.map(({ key, label, Icon }) => {
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`shrink-0 h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-obsidian text-white'
                      : 'text-gray-600 hover:bg-gray-100 hover:text-obsidian'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex-1 space-y-5">
        {banner ? (
          <div
            className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-sm font-medium ${
              banner.tone === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {banner.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">{banner.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss notification"
              className="p-1 rounded hover:bg-black/5 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : null}

        <OpsOverviewBar onNavigate={setActiveTab} />

        {activeTab === 'radar' ? (
          <div className="relative z-0 isolate">
            <LiveRadarView />
          </div>
        ) : null}

        {activeTab === 'deliveries' ? <ActiveDeliveriesView /> : null}

        {activeTab === 'payouts' ? <PayoutsQueueView /> : null}

        {activeTab === 'kyc' ? (
          <>
        {/* Status Summary Tabs */}
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {STATUS_TABS.map((tab) => {
            const active = statusFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.key);
                  setPage(1);
                  setMobileShowDetail(false);
                }}
                className={`p-3.5 rounded-xl border text-left transition-colors ${
                  active
                    ? 'bg-obsidian border-obsidian text-white'
                    : 'bg-white border-gray-200 text-obsidian hover:border-gray-300'
                }`}
              >
                <p
                  className={`text-[11px] font-semibold uppercase tracking-wide ${
                    active ? 'text-gray-300' : 'text-gray-500'
                  }`}
                >
                  {tab.label}
                </p>
                <p className="text-2xl font-bold tabular-nums mt-1 leading-none">
                  {getTabCount(tab.key)}
                </p>
              </button>
            );
          })}
        </section>

        {/* Master-Detail Workspace */}
        <section className="grid grid-cols-1 lg:grid-cols-[380px_1fr] gap-5 items-start">
          {/* Left Queue Column */}
          <div
            className={`bg-white border border-gray-200 rounded-2xl overflow-hidden ${
              mobileShowDetail ? 'hidden lg:block' : 'block'
            }`}
          >
            <div className="p-3.5 border-b border-gray-100">
              <div className="relative">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search name, phone, plate, tag..."
                  className="w-full h-10 pl-9 pr-9 rounded-xl bg-gray-50 border border-gray-200 text-xs text-obsidian placeholder:text-gray-400 focus:outline-none focus:bg-white focus:border-obsidian"
                />
                {searchInput ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchInput('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-obsidian"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </div>
              <div className="flex items-center justify-between mt-2.5 px-1 text-[11px] text-gray-500">
                <span>
                  {total} {total === 1 ? 'application' : 'applications'}
                </span>
                {debouncedSearch ? (
                  <span>Filtered by &quot;{debouncedSearch}&quot;</span>
                ) : null}
              </div>
            </div>

            {queueError ? (
              <div className="p-6 text-center">
                <p className="text-xs text-red-700 mb-3">{queueError}</p>
                <button
                  type="button"
                  onClick={() => void loadQueue(accessToken)}
                  className="px-3 h-8 rounded-lg border border-gray-300 text-xs font-semibold text-obsidian hover:bg-gray-50"
                >
                  Retry
                </button>
              </div>
            ) : loadingQueue ? (
              <div className="p-10 flex flex-col items-center justify-center text-gray-500">
                <Loader2 className="w-5 h-5 animate-spin mb-2 text-obsidian" />
                <p className="text-xs">Loading queue...</p>
              </div>
            ) : items.length === 0 ? (
              <div className="p-10 text-center">
                <p className="text-sm font-semibold text-obsidian mb-1">
                  No riders in this queue
                </p>
                <p className="text-xs text-gray-500">
                  Try another status tab or clear your search filter.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-gray-100 max-h-[68vh] overflow-y-auto">
                {items.map((row) => {
                  const isSelected = row.riderProfileId === selectedId;
                  const veh = row.activeVehicle;
                  const vehSummary = veh
                    ? `${formatVehicleClass(veh.vehicleClass, veh.bikeType)} - ${
                        veh.plateNumber || veh.fleetTag || veh.makeModel
                      }`
                    : 'No active vehicle';

                  return (
                    <button
                      key={row.riderProfileId}
                      type="button"
                      onClick={() => {
                        setSelectedId(row.riderProfileId);
                        setMobileShowDetail(true);
                      }}
                      className={`w-full text-left p-4 transition-colors ${
                        isSelected
                          ? 'bg-gray-50 border-l-4 border-l-obsidian pl-3'
                          : 'bg-white hover:bg-gray-50 border-l-4 border-l-transparent pl-3'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <p className="text-sm font-semibold text-obsidian truncate">
                          {row.applicant.fullName}
                        </p>
                        <ReadinessBadge
                          isReady={row.readiness.isReadyToApprove}
                          blockerCount={row.readiness.blockers.length}
                        />
                      </div>
                      <p className="text-xs text-gray-600 truncate">
                        {row.applicant.phoneNumber || row.applicant.email || 'No contact'}
                      </p>
                      <p className="text-xs text-gray-500 truncate mt-0.5">
                        {vehSummary}
                      </p>
                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        <StatusBadge status={row.kycStatus} />
                        <span className="text-[11px] text-gray-400">
                          {formatShortDate(row.updatedAt)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {totalPages > 1 ? (
              <div className="p-3 border-t border-gray-100 flex items-center justify-between text-xs">
                <button
                  type="button"
                  disabled={page <= 1 || loadingQueue}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-8 px-2.5 rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40 inline-flex items-center gap-1 font-medium"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev
                </button>
                <span className="text-gray-500 font-medium tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages || loadingQueue}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-8 px-2.5 rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40 inline-flex items-center gap-1 font-medium"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : null}
          </div>

          {/* Right Detail Column */}
          <div
            className={`lg:sticky lg:top-20 ${
              mobileShowDetail ? 'block' : 'hidden lg:block'
            }`}
          >
            <ApplicationDetail
              detail={detail}
              loading={loadingDetail}
              submitting={submittingReview}
              onBackMobile={() => setMobileShowDetail(false)}
              onSubmitReview={handleSubmitReview}
            />
          </div>
        </section>
          </>
        ) : null}
      </main>
    </div>
  );
}
