import React from 'react';
import { Navigation } from '../components/Navigation';
import { HealthChatbot } from '../components/HealthChatbot';

export default function AiAssistantPage() {
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navigation />
      <div className="flex-1">
        <HealthChatbot mode="page" isOpen />
      </div>
    </div>
  );
}
