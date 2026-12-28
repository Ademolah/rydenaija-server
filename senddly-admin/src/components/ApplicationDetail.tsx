import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bike,
  CheckCircle2,
  Clock,
  History,
  Landmark,
  Loader2,
  Mail,
  Phone,
  ShieldCheck,
  Truck,
  User,
  Users,
  XCircle,
} from 'lucide-react';
import {
  formatLagosDateTime,
  formatPayoutMatch,
  formatShortDate,
  formatStatusLabel,
  formatVehicleClass,
  isDateExpired,
} from '../lib/format';
import type {
  AdminRiderDecision,
  ReviewPayload,
  RiderDetailResponse,
} from '../types/admin';
import { ReadinessBadge, StatusBadge } from './StatusBadge';

interface ApplicationDetailProps {
  detail: RiderDetailResponse | null;
  loading: boolean;
  submitting: boolean;
  onBackMobile: () => void;
  onSubmitReview: (payload: ReviewPayload) => Promise<boolean>;
}

export function ApplicationDetail({
  detail,
  loading,
  submitting,
  onBackMobile,
  onSubmitReview,
}: ApplicationDetailProps) {
  const [reason, setReason] = useState('');
  const [overrideBlockers, setOverrideBlockers] = useState(false);
  const [markBoxInspected, setMarkBoxInspected] = useState(false);
  const [markGoodsInTransit, setMarkGoodsInTransit] = useState(false);
  const [pendingConfirm, setPendingConfirm] =
    useState<AdminRiderDecision | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const app = detail?.application ?? null;

  useEffect(() => {
    setReason('');
    setOverrideBlockers(false);
    setPendingConfirm(null);
    setLocalError(null);
    setMarkBoxInspected(Boolean(app?.activeVehicle?.isBoxInspected));
    setMarkGoodsInTransit(Boolean(app?.kycDetails.goodsInTransitVerified));
  }, [app?.riderProfileId, app?.updatedAt]);

  if (loading) {
    return (
      <div className="bg-white border border-gray-200 rounded-2xl p-10 flex flex-col items-center justify-center min-h-[420px] text-gray-500">
        <Loader2 className="w-6 h-6 animate-spin mb-3 text-obsidian" />
        <p className="text-sm font-medium">Loading application details...</p>
      </div>
    );
  }

  if (!detail || !app) {
    return (
      <div className="bg-white border border-gray-200 rounded-2xl p-10 flex flex-col items-center justify-center min-h-[420px] text-center">
        <div className="w-12 h-12 rounded-xl bg-gray-100 flex items-center justify-center mb-3 text-gray-500">
          <User className="w-5 h-5" />
        </div>
        <h2 className="text-base font-semibold text-obsidian mb-1">
          Select a rider application
        </h2>
        <p className="text-sm text-gray-500 max-w-xs">
          Pick an applicant from the queue to review verification checks, vehicle documents, and payout match status.
        </p>
      </div>
    );
  }

  const activeVehicle = app.activeVehicle;
  const isBicycle =
    activeVehicle?.vehicleClass.toUpperCase() === 'BIKE' &&
    String(activeVehicle?.bikeType ?? '').toUpperCase() === 'BICYCLE';
  const rwExpired =
    Boolean(activeVehicle?.roadworthinessExpiry) &&
    isDateExpired(activeVehicle?.roadworthinessExpiry);
  const insExpired =
    Boolean(activeVehicle?.insuranceExpiry) &&
    isDateExpired(activeVehicle?.insuranceExpiry);

  const buildPayload = (decision: AdminRiderDecision): ReviewPayload => {
    const cleanReason = reason.trim();
    const payload: ReviewPayload = {
      decision,
      reason: cleanReason || null,
    };

    if (
      decision === 'APPROVE' &&
      !app.readiness.isReadyToApprove &&
      overrideBlockers
    ) {
      payload.overrideBlockers = true;
    }

    if (markGoodsInTransit !== app.kycDetails.goodsInTransitVerified) {
      payload.markGoodsInTransitVerified = markGoodsInTransit;
    }

    if (
      activeVehicle &&
      markBoxInspected !== Boolean(activeVehicle.isBoxInspected)
    ) {
      payload.markBoxInspected = markBoxInspected;
    }

    return payload;
  };

  const requestDecision = (decision: AdminRiderDecision) => {
    setLocalError(null);
    const cleanReason = reason.trim();

    if (decision === 'APPROVE' && !app.readiness.isReadyToApprove) {
      if (!overrideBlockers) {
        setLocalError(
          'This applicant has unmet required checks. Enable the override checkbox and enter a written reason before approving.'
        );
        return;
      }
      if (cleanReason.length < 5) {
        setLocalError(
          'Enter an override reason (at least 5 characters) to approve with unmet checks.'
        );
        return;
      }
      setPendingConfirm('APPROVE');
      return;
    }

    if (
      (decision === 'REJECT' || decision === 'SUSPEND') &&
      cleanReason.length < 5
    ) {
      setLocalError(
        `Enter a clear reason (at least 5 characters) before ${
          decision === 'REJECT' ? 'rejecting' : 'suspending'
        } this rider.`
      );
      return;
    }

    if (decision === 'REJECT' || decision === 'SUSPEND') {
      setPendingConfirm(decision);
      return;
    }

    void executeDecision(decision);
  };

  const executeDecision = async (decision: AdminRiderDecision) => {
    setLocalError(null);
    const ok = await onSubmitReview(buildPayload(decision));
    if (ok) {
      setPendingConfirm(null);
    }
  };

  const VehicleIcon =
    activeVehicle?.vehicleClass.toUpperCase() === 'BIKE' ? Bike : Truck;

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={onBackMobile}
        className="lg:hidden inline-flex items-center gap-1.5 text-sm font-semibold text-gray-700 hover:text-obsidian"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to queue
      </button>

      {/* Header Card */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <StatusBadge status={app.kycStatus} />
              <ReadinessBadge
                isReady={app.readiness.isReadyToApprove}
                blockerCount={app.readiness.blockers.length}
              />
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-gray-100 text-gray-700 border border-gray-200">
                Tier {app.applicant.kycTier}
              </span>
              {app.isOnline ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Online
                </span>
              ) : null}
            </div>
            <h2 className="text-xl font-bold tracking-tight text-obsidian truncate">
              {app.applicant.fullName}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-gray-600">
              {app.applicant.phoneNumber ? (
                <a
                  href={`tel:${app.applicant.phoneNumber}`}
                  className="inline-flex items-center gap-1.5 hover:text-obsidian"
                >
                  <Phone className="w-3.5 h-3.5 text-gray-400" />
                  {app.applicant.phoneNumber}
                </a>
              ) : null}
              {app.applicant.email ? (
                <a
                  href={`mailto:${app.applicant.email}`}
                  className="inline-flex items-center gap-1.5 hover:text-obsidian break-all"
                >
                  <Mail className="w-3.5 h-3.5 text-gray-400" />
                  {app.applicant.email}
                </a>
              ) : null}
            </div>
          </div>

          <div className="text-xs text-gray-500 space-y-1 sm:text-right shrink-0">
            <div className="flex sm:justify-end items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-gray-400" />
              <span>Submitted {formatLagosDateTime(app.submittedAt)}</span>
            </div>
            <div>Updated {formatLagosDateTime(app.updatedAt)}</div>
            <div className="font-mono text-[11px] text-gray-400">
              ID: {app.riderProfileId.slice(0, 8).toUpperCase()}
            </div>
          </div>
        </div>
      </div>

      {/* Readiness Checklist */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-obsidian" />
            <h3 className="text-sm font-bold text-obsidian">
              Automated Readiness Checks
            </h3>
          </div>
          <span
            className={`text-xs font-semibold ${
              app.readiness.isReadyToApprove
                ? 'text-emerald-700'
                : 'text-red-700'
            }`}
          >
            {app.readiness.isReadyToApprove
              ? 'All required checks passed'
              : `${app.readiness.blockers.length} required ${
                  app.readiness.blockers.length === 1 ? 'check' : 'checks'
                } failed`}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {app.readiness.checks.map((check) => {
            const toneClass = check.passed
              ? 'bg-emerald-50/60 border-emerald-200'
              : check.required
                ? 'bg-red-50/70 border-red-200'
                : 'bg-gray-50 border-gray-200';
            return (
              <div
                key={check.key}
                className={`p-3 rounded-xl border flex items-start gap-2.5 ${toneClass}`}
              >
                {check.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                ) : check.required ? (
                  <XCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-xs font-semibold text-obsidian">
                      {check.label}
                    </p>
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                      {check.required ? 'Required' : 'Optional'}
                    </span>
                  </div>
                  <p className="text-xs text-gray-600 mt-0.5 leading-relaxed">
                    {check.detail}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Vehicle + KYC + Payout Details */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="bg-white border border-gray-200 rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <VehicleIcon className="w-4 h-4 text-obsidian" />
            <h3 className="text-sm font-bold text-obsidian">Active Vehicle</h3>
            {app.vehicles.length > 1 ? (
              <span className="text-[11px] font-medium text-gray-500 ml-auto">
                {app.vehicles.length} total vehicles
              </span>
            ) : null}
          </div>

          {activeVehicle ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
              <div>
                <dt className="text-gray-500 font-medium">Class</dt>
                <dd className="text-obsidian font-semibold mt-0.5">
                  {formatVehicleClass(
                    activeVehicle.vehicleClass,
                    activeVehicle.bikeType
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-gray-500 font-medium">Make &amp; Model</dt>
                <dd className="text-obsidian font-semibold mt-0.5">
                  {activeVehicle.makeModel}
                </dd>
              </div>
              <div>
                <dt className="text-gray-500 font-medium">
                  {isBicycle ? 'Fleet Tag' : 'Plate Number'}
                </dt>
                <dd className="text-obsidian font-semibold font-mono mt-0.5">
                  {isBicycle
                    ? activeVehicle.fleetTag || 'Not assigned'
                    : activeVehicle.plateNumber || 'Missing'}
                </dd>
              </div>
              <div>
                <dt className="text-gray-500 font-medium">Fuel &amp; Capacity</dt>
                <dd className="text-obsidian font-semibold mt-0.5">
                  {activeVehicle.fuelType} / {activeVehicle.boxCapacityLiters}L
                </dd>
              </div>
              {!isBicycle ? (
                <>
                  <div>
                    <dt className="text-gray-500 font-medium">Roadworthiness</dt>
                    <dd
                      className={`font-semibold mt-0.5 ${
                        !activeVehicle.roadworthinessExpiry || rwExpired
                          ? 'text-red-700'
                          : 'text-obsidian'
                      }`}
                    >
                      {activeVehicle.roadworthinessExpiry
                        ? formatShortDate(activeVehicle.roadworthinessExpiry)
                        : 'Missing'}
                      {rwExpired ? ' (Expired)' : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500 font-medium">Insurance</dt>
                    <dd
                      className={`font-semibold mt-0.5 ${
                        !activeVehicle.insuranceExpiry || insExpired
                          ? 'text-red-700'
                          : 'text-obsidian'
                      }`}
                    >
                      {activeVehicle.insuranceExpiry
                        ? formatShortDate(activeVehicle.insuranceExpiry)
                        : 'Missing'}
                      {insExpired ? ' (Expired)' : ''}
                    </dd>
                  </div>
                </>
              ) : null}
              <div className="col-span-2 pt-1 border-t border-gray-100 flex items-center justify-between">
                <span className="text-gray-500 font-medium">Box Inspected</span>
                <span className="font-semibold text-obsidian">
                  {activeVehicle.isBoxInspected ? 'Yes' : 'Not yet'}
                </span>
              </div>
            </dl>
          ) : (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
              No active vehicle attached to this rider profile.
            </p>
          )}
        </div>

        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-4">
              <Users className="w-4 h-4 text-obsidian" />
              <h3 className="text-sm font-bold text-obsidian">
                KYC &amp; Guarantors
              </h3>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
              <div>
                <dt className="text-gray-500 font-medium">NIN Status</dt>
                <dd
                  className={`font-semibold mt-0.5 ${
                    app.kycDetails.ninVerified
                      ? 'text-emerald-700'
                      : 'text-red-700'
                  }`}
                >
                  {app.kycDetails.ninVerified
                    ? 'Verified (hashed)'
                    : 'Not verified'}
                </dd>
              </div>
              <div>
                <dt className="text-gray-500 font-medium">Goods-in-Transit</dt>
                <dd className="text-obsidian font-semibold mt-0.5">
                  {app.kycDetails.goodsInTransitVerified ? 'Verified' : 'Not yet'}
                </dd>
              </div>
              <div>
                <dt className="text-gray-500 font-medium">LASDRI Card</dt>
                <dd className="text-obsidian font-semibold mt-0.5">
                  {app.kycDetails.lasdriCardNumber || 'Not provided'}
                </dd>
              </div>
              <div>
                <dt className="text-gray-500 font-medium">LASSRA ID</dt>
                <dd className="text-obsidian font-semibold mt-0.5">
                  {app.kycDetails.lassraId || 'Not provided'}
                </dd>
              </div>
              <div className="col-span-2 pt-2 border-t border-gray-100">
                <dt className="text-gray-500 font-medium">Guarantor 1</dt>
                <dd className="text-obsidian font-semibold mt-0.5">
                  {app.kycDetails.guarantor1Name || 'Missing'}
                  {app.kycDetails.guarantor1Phone ? (
                    <a
                      href={`tel:${app.kycDetails.guarantor1Phone}`}
                      className="ml-2 font-normal text-gray-600 underline"
                    >
                      {app.kycDetails.guarantor1Phone}
                    </a>
                  ) : null}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-gray-500 font-medium">Guarantor 2</dt>
                <dd className="text-obsidian font-semibold mt-0.5">
                  {app.kycDetails.guarantor2Name ? (
                    <>
                      {app.kycDetails.guarantor2Name}
                      {app.kycDetails.guarantor2Phone ? (
                        <a
                          href={`tel:${app.kycDetails.guarantor2Phone}`}
                          className="ml-2 font-normal text-gray-600 underline"
                        >
                          {app.kycDetails.guarantor2Phone}
                        </a>
                      ) : null}
                    </>
                  ) : (
                    <span className="font-normal text-gray-500">
                      Not provided
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <Landmark className="w-4 h-4 text-obsidian" />
              <h3 className="text-sm font-bold text-obsidian">
                Payout Bank Account
              </h3>
            </div>
            {app.payoutAccount.accountLast4 ? (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                <div>
                  <dt className="text-gray-500 font-medium">Bank</dt>
                  <dd className="text-obsidian font-semibold mt-0.5">
                    {app.payoutAccount.bankName ||
                      app.payoutAccount.bankCode ||
                      'Unknown bank'}
                  </dd>
                </div>
                <div>
                  <dt className="text-gray-500 font-medium">Account Number</dt>
                  <dd className="text-obsidian font-semibold font-mono mt-0.5">
                    {app.payoutAccount.accountLast4}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-gray-500 font-medium">Account Name</dt>
                  <dd className="text-obsidian font-semibold mt-0.5">
                    {app.payoutAccount.accountName || 'Unavailable'}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-gray-500 font-medium">Name Match</dt>
                  <dd
                    className={`font-semibold mt-0.5 ${
                      app.payoutAccount.nameMatch === 'MATCHED'
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {formatPayoutMatch(app.payoutAccount.nameMatch)}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-xs text-gray-500">
                No verified payout bank account linked yet. Rider can add it after approval.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Decision Controls */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6">
        <h3 className="text-sm font-bold text-obsidian mb-1">Review Decision</h3>
        <p className="text-xs text-gray-500 mb-4">
          Decisions update the rider app in real time via Socket.IO, send a push notification, and log an audit record.
        </p>

        <div className="flex flex-wrap gap-4 mb-4 pb-4 border-b border-gray-100">
          {activeVehicle ? (
            <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={markBoxInspected}
                onChange={(e) => setMarkBoxInspected(e.target.checked)}
                className="w-4 h-4 rounded border-gray-300 text-obsidian focus:ring-obsidian"
              />
              Mark delivery box inspected
            </label>
          ) : null}

          <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={markGoodsInTransit}
              onChange={(e) => setMarkGoodsInTransit(e.target.checked)}
              className="w-4 h-4 rounded border-gray-300 text-obsidian focus:ring-obsidian"
            />
            Mark goods-in-transit verified
          </label>
        </div>

        {!app.readiness.isReadyToApprove ? (
          <label className="mb-4 flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={overrideBlockers}
              onChange={(e) => {
                setOverrideBlockers(e.target.checked);
                setPendingConfirm(null);
              }}
              className="w-4 h-4 mt-0.5 rounded border-amber-400 text-amber-800 focus:ring-amber-600"
            />
            <span>
              <span className="font-semibold">Override unmet checks</span> - check this only if you verified missing items offline. A written reason is required and logged permanently.
            </span>
          </label>
        ) : null}

        <label
          htmlFor="review-reason"
          className="block text-xs font-semibold text-gray-700 mb-1.5"
        >
          Review note / reason{' '}
          <span className="font-normal text-gray-500">
            (required for Reject, Suspend, or Override Approve)
          </span>
        </label>
        <textarea
          id="review-reason"
          rows={3}
          maxLength={500}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            if (localError) setLocalError(null);
          }}
          placeholder="Example: Insurance policy expired; please upload renewed document."
          className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-sm text-obsidian placeholder:text-gray-400 focus:outline-none focus:border-obsidian resize-none"
        />

        {localError ? (
          <div className="mt-3 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
            <span>{localError}</span>
          </div>
        ) : null}

        {pendingConfirm ? (
          <div className="mt-4 p-4 rounded-xl bg-gray-50 border border-gray-300">
            <p className="text-xs font-semibold text-obsidian mb-1">
              Confirm{' '}
              {pendingConfirm === 'APPROVE'
                ? 'Override Approval'
                : pendingConfirm === 'REJECT'
                  ? 'Rejection'
                  : 'Suspension'}{' '}
              for {app.applicant.fullName}?
            </p>
            <p className="text-xs text-gray-600 mb-3">
              Reason logged: &quot;{reason.trim()}&quot;
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void executeDecision(pendingConfirm)}
                className={`px-4 h-9 rounded-lg text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50 ${
                  pendingConfirm === 'APPROVE'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-red-700 hover:bg-red-800'
                }`}
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : null}
                Yes, confirm
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setPendingConfirm(null)}
                className="px-4 h-9 rounded-lg border border-gray-300 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={() => requestDecision('APPROVE')}
              className="h-10 px-4 rounded-xl bg-obsidian text-white text-xs font-semibold hover:bg-gray-900 disabled:opacity-50 inline-flex items-center gap-2"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              {app.readiness.isReadyToApprove
                ? 'Approve Rider'
                : 'Approve (Override)'}
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => requestDecision('REJECT')}
              className="h-10 px-4 rounded-xl border border-red-300 bg-white text-red-700 text-xs font-semibold hover:bg-red-50 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <XCircle className="w-4 h-4" />
              Reject
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => requestDecision('SUSPEND')}
              className="h-10 px-4 rounded-xl border border-amber-300 bg-white text-amber-800 text-xs font-semibold hover:bg-amber-50 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <AlertTriangle className="w-4 h-4" />
              Suspend
            </button>

            {app.kycStatus !== 'UNDER_REVIEW' ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => requestDecision('SET_UNDER_REVIEW')}
                className="h-10 px-4 rounded-xl border border-gray-300 bg-white text-gray-700 text-xs font-semibold hover:bg-gray-50 disabled:opacity-50"
              >
                Move to Under Review
              </button>
            ) : null}
          </div>
        )}
      </div>

      {/* Audit History */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <History className="w-4 h-4 text-obsidian" />
          <h3 className="text-sm font-bold text-obsidian">
            Review Audit History
          </h3>
        </div>

        {detail.reviewHistory.length === 0 ? (
          <p className="text-xs text-gray-500">
            No admin review decisions recorded yet for this application.
          </p>
        ) : (
          <div className="space-y-3">
            {detail.reviewHistory.map((item) => {
              const overrideUsed = Boolean(
                item.readinessSnapshot && item.readinessSnapshot.overrideUsed
              );
              return (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl bg-gray-50 border border-gray-200"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-obsidian">
                      <span>{formatStatusLabel(item.previousStatus)}</span>
                      <span className="text-gray-400">-&gt;</span>
                      <StatusBadge status={item.newStatus} />
                      {overrideUsed ? (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold border border-amber-200">
                          Override used
                        </span>
                      ) : null}
                    </div>
                    <span className="text-[11px] text-gray-500">
                      {formatLagosDateTime(item.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-gray-600">
                    By {item.reviewerName || 'Admin'}
                  </p>
                  {item.reason ? (
                    <p className="text-xs text-obsidian mt-1.5 leading-relaxed">
                      &quot;{item.reason}&quot;
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
