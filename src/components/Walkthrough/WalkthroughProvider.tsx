import React, { useState, useEffect, createContext, useContext } from 'react';
import Joyride, { ACTIONS, CallBackProps, STATUS, Step } from 'react-joyride';
import { useLocation } from 'react-router-dom';
import { useAuthStore } from '../../store/auth.store';
import { walkthroughSteps } from './steps';

const LEGACY_STORAGE_KEY = 'hasSeenWalkthrough';
const getStorageKey = (userId: string) => `hasSeenWalkthrough:${userId}`;

interface WalkthroughContextType {
    restartWalkthrough: () => void;
}

const WalkthroughContext = createContext<WalkthroughContextType | undefined>(undefined);

interface WalkthroughProviderProps {
    children: React.ReactNode;
}

export const WalkthroughProvider: React.FC<WalkthroughProviderProps> = ({ children }) => {
    const [run, setRun] = useState(false);
    const [steps] = useState<Step[]>(walkthroughSteps);
    const [tourKey, setTourKey] = useState(0);
    const location = useLocation();
    const { isAuthenticated, user } = useAuthStore();
    const userId = user?.id;

    useEffect(() => {
        const isDashboard = location.pathname.startsWith('/dashboard');

        if (!isAuthenticated || !userId || !isDashboard) {
            setRun(false);
            return;
        }

        const storageKey = getStorageKey(userId);
        // Migrate the old global flag once to the active user's key, then remove it
        // so other users logging in on the same browser still see their first-time tour.
        if (
            localStorage.getItem(storageKey) === null &&
            localStorage.getItem(LEGACY_STORAGE_KEY) === 'true'
        ) {
            localStorage.setItem(storageKey, 'true');
            localStorage.removeItem(LEGACY_STORAGE_KEY);
        }

        const hasSeenWalkthrough = localStorage.getItem(storageKey) === 'true';

        if (!hasSeenWalkthrough) {
            // Delay to ensure dashboard content is rendered
            const timer = setTimeout(() => {
                setRun(true);
            }, 1500);
            return () => clearTimeout(timer);
        } else {
            setRun(false);
        }
    }, [location.pathname, isAuthenticated, userId]);

    const handleJoyrideCallback = (data: CallBackProps) => {
        const { status, action } = data;
        const finishedStatuses: string[] = [STATUS.FINISHED, STATUS.SKIPPED];

        if (finishedStatuses.includes(status) || action === ACTIONS.CLOSE) {
            setRun(false);
            if (userId) {
                localStorage.setItem(getStorageKey(userId), 'true');
            }
        }
    };

    const restartWalkthrough = () => {
        if (userId) {
            localStorage.removeItem(getStorageKey(userId));
        }
        localStorage.removeItem(LEGACY_STORAGE_KEY);
        setTourKey(prev => prev + 1);
        setRun(true);
    };

    return (
        <WalkthroughContext.Provider value={{ restartWalkthrough }}>
            <Joyride
                key={tourKey}
                steps={steps}
                run={run}
                continuous
                showProgress
                showSkipButton
                callback={handleJoyrideCallback}
                styles={{
                    options: {
                        primaryColor: '#3b82f6', // Match app's primary blue
                        zIndex: 10000,
                    },
                }}
            />
            {children}
        </WalkthroughContext.Provider>
    );
};

export const useWalkthrough = () => {
    const context = useContext(WalkthroughContext);
    if (context === undefined) {
        throw new Error('useWalkthrough must be used within a WalkthroughProvider');
    }
    return context;
};
