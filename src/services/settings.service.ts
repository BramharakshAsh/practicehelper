import { supabase } from './supabase';
import { useAuthStore } from '../store/auth.store';
import { Firm } from '../types';

class SettingsService {
    async getFirmProfile(): Promise<Firm | null> {
        const user = useAuthStore.getState().user;
        if (!user?.firm_id) return null;

        const { data, error } = await supabase
            .from('firms')
            .select('*')
            .eq('id', user.firm_id)
            .single();

        if (error) throw error;
        return data;
    }

    async updateFirmProfile(updates: Partial<Firm>): Promise<Firm> {
        const user = useAuthStore.getState().user;
        if (!user?.firm_id) throw new Error('User not authenticated');

        const { data, error } = await supabase
            .from('firms')
            .update(updates)
            .eq('id', user.firm_id)
            .select()
            .single();

        if (error) throw error;
        return data;
    }

    async updateReportingSettings(
        dailyReportingEnabled: boolean,
        unreportedDaysLockThreshold: number
    ): Promise<Firm> {
        const user = useAuthStore.getState().user;
        if (!user?.firm_id) throw new Error('User not authenticated');

        const { data, error } = await supabase.rpc('update_firm_reporting_settings', {
            p_daily_reporting_enabled: dailyReportingEnabled,
            p_unreported_days_lock_threshold: unreportedDaysLockThreshold,
        });

        if (error) throw error;
        return data as Firm;
    }
}

export const settingsService = new SettingsService();
