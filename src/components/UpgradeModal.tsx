import { useState } from 'react';

export function useUpgradeModal() {
    const [isOpen, setIsOpen] = useState(false);
    
    const openUpgradeModal = () => setIsOpen(true);
    const closeUpgradeModal = () => setIsOpen(false);

    return { isOpen, openUpgradeModal, closeUpgradeModal };
}
