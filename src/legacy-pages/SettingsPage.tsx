import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSettingsStore } from '../store/settings.store';
import { Save, Building2, Check, CreditCard, Zap, ClipboardCheck, AlertTriangle } from 'lucide-react';
import { useAuthStore } from '../store/auth.store';
import { SubscriptionService } from '../services/subscription.service';
import { authService } from '../services/auth.service';
import {
    DEFAULT_UNREPORTED_LOCK_THRESHOLD,
    MAX_LOCK_THRESHOLD,
    MIN_LOCK_THRESHOLD,
} from '../utils/reporting-window';

const INPUT_CLASS =
    'w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 shadow-sm transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:bg-gray-100 disabled:text-gray-500 disabled:cursor-not-allowed';

const LimitCard = ({ label, limit, icon }: { label: string, limit: number, icon: React.ReactNode }) => (
    <div className="bg-white p-3 rounded-lg border border-gray-100 flex items-center justify-between">
        <div className="flex items-center space-x-2">
            <div className="p-1.5 bg-gray-50 rounded text-gray-400">
                {icon}
            </div>
            <span className="text-sm font-medium text-gray-700">{label}</span>
        </div>
        <span className="text-sm font-bold text-gray-900">
            {limit === Infinity ? 'Unlimited' : limit}
        </span>
    </div>
);

const SettingsPage: React.FC = () => {
    const {
        firm: settingsFirm,
        fetchFirmProfile,
        updateFirmProfile,
        updateReportingSettings,
        isLoading,
    } = useSettingsStore();
    const { user, firm: authFirm, setFirm } = useAuthStore();
    const isPartner = user?.role === 'partner';
    const navigate = useNavigate();

    // Form States
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [phone, setPhone] = useState('');
    const [website, setWebsite] = useState('');
    const [address, setAddress] = useState('');
    const [gstin, setGstin] = useState('');
    const [pan, setPan] = useState('');

    const [saveMessage, setSaveMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    // Daily Reporting Settings (Partner only)
    const [dailyReportingEnabled, setDailyReportingEnabled] = useState(true);
    const [unreportedLockThreshold, setUnreportedLockThreshold] = useState(
        DEFAULT_UNREPORTED_LOCK_THRESHOLD
    );
    const [reportingError, setReportingError] = useState<string | null>(null);

    useEffect(() => {
        fetchFirmProfile();
    }, [fetchFirmProfile]);

    useEffect(() => {
        if (settingsFirm) {
            setName(settingsFirm.name || '');
            setEmail(settingsFirm.email || '');
            setPhone(settingsFirm.contact_number || '');
            setWebsite(settingsFirm.website || '');
            setAddress(settingsFirm.address || '');
            setGstin(settingsFirm.gstin || '');
            setPan(settingsFirm.pan || '');
            setDailyReportingEnabled(settingsFirm.daily_reporting_enabled !== false);
            setUnreportedLockThreshold(
                settingsFirm.unreported_days_lock_threshold ?? DEFAULT_UNREPORTED_LOCK_THRESHOLD
            );
            setReportingError(null);
        }
    }, [settingsFirm]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setReportingError(null);
        setSaveMessage(null);

        if (isPartner) {
            if (
                !Number.isInteger(unreportedLockThreshold) ||
                unreportedLockThreshold < MIN_LOCK_THRESHOLD ||
                unreportedLockThreshold > MAX_LOCK_THRESHOLD
            ) {
                setReportingError(
                    `Please enter a whole number between ${MIN_LOCK_THRESHOLD} and ${MAX_LOCK_THRESHOLD}.`
                );
                return;
            }
        }

        try {
            await updateFirmProfile({
                name,
                email,
                contact_number: phone,
                website,
                address,
                gstin,
                pan,
            });

            if (isPartner) {
                await updateReportingSettings(dailyReportingEnabled, unreportedLockThreshold);
            }

            setSaveMessage({ type: 'success', text: 'Settings saved successfully!' });
        } catch (error) {
            console.error('Failed to save settings:', error);
            setSaveMessage({ type: 'error', text: 'Failed to save settings. Please try again.' });
        }
    };

    return (
        <div className="max-w-4xl mx-auto space-y-6 pb-10">
            <h1 className="text-2xl font-bold text-gray-900">Firm Settings</h1>

            <form onSubmit={handleSubmit} className="space-y-6">

                {/* Firm Profile Section */}
                <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
                    <div className="flex items-center space-x-2 mb-6 pb-4 border-b border-gray-100">
                        <Building2 className="h-5 w-5 text-blue-600" />
                        <h2 className="text-lg font-bold text-gray-900">Firm Profile</h2>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1.5">Firm Name</label>
                            <input
                                type="text"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                placeholder="e.g., Sharma & Associates LLP"
                                className={INPUT_CLASS}
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1.5">Email</label>
                            <input
                                type="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                placeholder="contact@yourfirm.com"
                                className={INPUT_CLASS}
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1.5">Phone</label>
                            <input
                                type="text"
                                value={phone}
                                onChange={(e) => setPhone(e.target.value)}
                                placeholder="+91 98765 43210"
                                className={INPUT_CLASS}
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1.5">Website</label>
                            <input
                                type="text"
                                value={website}
                                onChange={(e) => setWebsite(e.target.value)}
                                placeholder="https://yourfirm.com"
                                className={INPUT_CLASS}
                            />
                        </div>
                        <div className="md:col-span-2">
                            <label className="block text-sm font-medium text-gray-700 mb-1.5">Address</label>
                            <textarea
                                value={address}
                                onChange={(e) => setAddress(e.target.value)}
                                rows={3}
                                placeholder="Registered office address"
                                className={INPUT_CLASS}
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1.5">GSTIN</label>
                            <input
                                type="text"
                                value={gstin}
                                onChange={(e) => setGstin(e.target.value)}
                                placeholder="22AAAAA0000A1Z5"
                                className={`${INPUT_CLASS} uppercase`}
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1.5">PAN</label>
                            <input
                                type="text"
                                value={pan}
                                onChange={(e) => setPan(e.target.value)}
                                placeholder="ABCDE1234F"
                                className={`${INPUT_CLASS} uppercase`}
                            />
                        </div>
                    </div>
                </div>

                {/* [HIDDEN TEMPORARILY] Invoice Settings section removed from UI until invoicing is enabled */}

                {/* Daily Task Reporting Settings (Partner Only) */}
                {isPartner && (
                    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
                        <div className="flex items-center space-x-2 mb-6 pb-4 border-b border-gray-100">
                            <ClipboardCheck className="h-5 w-5 text-orange-600" />
                            <h2 className="text-lg font-bold text-gray-900">Daily Task Reporting</h2>
                        </div>

                        <div className="space-y-6">
                            <div className="flex items-start justify-between gap-4 p-4 rounded-xl border border-gray-200 bg-gray-50/70">
                                <div>
                                    <label
                                        htmlFor="daily-reporting-toggle"
                                        className="block text-sm font-semibold text-gray-900"
                                    >
                                        Require daily task reporting
                                    </label>
                                    <p className="text-xs text-gray-600 mt-1">
                                        When enabled, non-partner staff must submit a daily closure update between 6:00 PM and 6:00 AM for tasks created before 6:00 PM. Tasks assigned to partners are always exempt.
                                    </p>
                                </div>
                                <button
                                    id="daily-reporting-toggle"
                                    type="button"
                                    role="switch"
                                    aria-checked={dailyReportingEnabled}
                                    onClick={() => setDailyReportingEnabled((prev) => !prev)}
                                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 ${
                                        dailyReportingEnabled ? 'bg-blue-600' : 'bg-gray-300'
                                    }`}
                                >
                                    <span
                                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                                            dailyReportingEnabled ? 'translate-x-5' : 'translate-x-0'
                                        }`}
                                    />
                                </button>
                            </div>

                            {!dailyReportingEnabled && (
                                <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                                    <p>
                                        Saving with reporting disabled will stop evening reminders, daily closure popups, and automatic account locks for your firm. It will also clear all existing <strong>Unreported</strong> task flags and automatically unlock any currently blocked staff accounts.
                                    </p>
                                </div>
                            )}

                            <div className={dailyReportingEnabled ? '' : 'opacity-50'}>
                                <label
                                    htmlFor="unreported-lock-threshold"
                                    className="block text-sm font-medium text-gray-700 mb-1"
                                >
                                    Unreported days before account block
                                </label>
                                <input
                                    id="unreported-lock-threshold"
                                    type="number"
                                    min={MIN_LOCK_THRESHOLD}
                                    max={MAX_LOCK_THRESHOLD}
                                    step={1}
                                    disabled={!dailyReportingEnabled}
                                    value={unreportedLockThreshold}
                                    onChange={(e) => {
                                        const parsed = parseInt(e.target.value, 10);
                                        setUnreportedLockThreshold(Number.isNaN(parsed) ? 0 : parsed);
                                        setReportingError(null);
                                    }}
                                    className={`${INPUT_CLASS} max-w-xs`}
                                />
                                <p className="text-xs text-gray-500 mt-1">
                                    Staff accounts are automatically locked once their missed reporting days reach {unreportedLockThreshold || MIN_LOCK_THRESHOLD}. Allowed range: {MIN_LOCK_THRESHOLD}–{MAX_LOCK_THRESHOLD} days.
                                </p>
                                {reportingError && (
                                    <p className="text-xs font-medium text-red-600 mt-1">{reportingError}</p>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* Subscription Section */}
                <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
                    <div className="flex items-center space-x-2 mb-6">
                        <CreditCard className="h-5 w-5 text-purple-600" />
                        <h2 className="text-lg font-bold text-gray-900">Subscription & Limits</h2>
                    </div>

                    <div className={`${authFirm?.subscription_tier === 'growth' ? 'bg-indigo-50 border-indigo-100' : 'bg-gray-50 border-gray-100'} border rounded-xl p-6`}>
                        <div className="flex flex-col md:flex-row justify-between items-center gap-4">
                            <div>
                                <div className="flex items-center space-x-3">
                                    <h3 className="text-xl font-bold text-gray-900 capitalize">
                                        {authFirm?.subscription_tier || 'Free'} Tier
                                    </h3>
                                    {authFirm?.subscription_tier === 'growth' && (
                                        <span className="bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full text-xs font-bold uppercase">
                                            Active
                                        </span>
                                    )}
                                </div>
                                <p className="text-sm text-gray-600 mt-1">
                                    {authFirm?.subscription_tier === 'growth'
                                        ? 'Enjoy expanded limits and premium features.'
                                        : 'Basic features for small firms. Upgrade to remove limits.'}
                                </p>
                            </div>


                            {authFirm?.subscription_tier !== 'growth' ? (
                                <button
                                    type="button"
                                    onClick={() => navigate('/dashboard/upgrade')}
                                    className="px-6 py-2 bg-purple-600 text-white font-bold rounded-lg hover:bg-purple-700 transition-colors shadow-sm flex items-center"
                                >
                                    <Zap className="h-4 w-4 mr-2" />
                                    Upgrade to Growth (₹999/mo)
                                </button>
                            ) : (
                                <div className="text-right flex flex-col items-end gap-2">
                                    <div className="flex items-center gap-2">
                                        <span className={`px-2 py-0.5 rounded-full text-xs font-bold uppercase ${authFirm?.subscription_status === 'cancelled'
                                            ? 'bg-red-100 text-red-700'
                                            : 'bg-green-100 text-green-700'
                                            }`}>
                                            {authFirm?.subscription_status === 'cancelled' ? 'Cancelling' : 'Active'}
                                        </span>
                                    </div>

                                    {authFirm?.subscription_status === 'active' && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                if (confirm('Are you sure you want to cancel? You will retain access until the end of your billing period.')) {
                                                    try {
                                                        if (authFirm?.id) {
                                                            await SubscriptionService.cancelSubscription(authFirm.id);
                                                            const updatedFirm = await authService.getFirm(authFirm.id);
                                                            setFirm(updatedFirm);
                                                        }
                                                    } catch (e) {
                                                        console.error(e);
                                                        alert('Cancellation failed.');
                                                    }
                                                }
                                            }}
                                            className="text-xs text-red-600 hover:text-red-700 underline"
                                        >
                                            Cancel Subscription
                                        </button>
                                    )}

                                    {authFirm?.subscription_status === 'cancelled' && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                if (confirm('Resume your Growth subscription?')) {
                                                    try {
                                                        if (authFirm?.id) {
                                                            await SubscriptionService.resumeSubscription(authFirm.id);
                                                            const updatedFirm = await authService.getFirm(authFirm.id);
                                                            setFirm(updatedFirm);
                                                        }
                                                    } catch (e) {
                                                        console.error(e);
                                                        alert('Resuming failed.');
                                                    }
                                                }
                                            }}
                                            className="text-xs text-green-600 hover:text-green-700 font-bold underline"
                                        >
                                            Resume Subscription
                                        </button>
                                    )}

                                    {authFirm?.subscription_end_date && (
                                        <p className="text-xs text-gray-500">
                                            Access until: {new Date(authFirm.subscription_end_date).toLocaleDateString()}
                                        </p>
                                    )}

                                    {!authFirm?.subscription_end_date && (
                                        <p className="text-xs text-indigo-600 font-medium">Next billing date:
                                            {authFirm?.subscription_updated_at
                                                ? new Date(new Date(authFirm.subscription_updated_at).setMonth(new Date(authFirm.subscription_updated_at).getMonth() + 1)).toLocaleDateString()
                                                : new Date().toLocaleDateString()
                                            }
                                        </p>
                                    )}
                                </div>
                            )}
                        </div>

                        <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <LimitCard
                                label="Users"
                                limit={SubscriptionService.getLimits(authFirm).maxUsers}
                                icon={<Building2 className="h-4 w-4" />}
                            />
                            <LimitCard
                                label="Clients"
                                limit={SubscriptionService.getLimits(authFirm).maxClients}
                                icon={<Building2 className="h-4 w-4" />}
                            />
                            <LimitCard
                                label="Audits / Month"
                                limit={SubscriptionService.getLimits(authFirm).maxAuditsPerMonth}
                                icon={<Check className="h-4 w-4" />}
                            />
                        </div>
                    </div>
                </div>

                {saveMessage && (
                    <div
                        className={`rounded-lg px-4 py-3 text-sm font-medium border ${
                            saveMessage.type === 'success'
                                ? 'bg-green-50 border-green-200 text-green-800'
                                : 'bg-red-50 border-red-200 text-red-700'
                        }`}
                    >
                        {saveMessage.text}
                    </div>
                )}

                <div className="flex justify-end">
                    <button
                        type="submit"
                        disabled={isLoading}
                        className="flex items-center px-6 py-2 bg-blue-600 text-white font-bold rounded-lg hover:bg-blue-700 transition-colors shadow-sm disabled:opacity-50"
                    >
                        <Save className="h-5 w-5 mr-2" />
                        Save Settings
                    </button>
                </div>
            </form>
        </div>
    );
};

export default SettingsPage;
