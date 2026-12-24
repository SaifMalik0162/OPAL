import React from "react";
import "./onboarding-ambient.css";
export function OnboardingAmbient({leaving=false}) {
  return <div className="onboarding-ambient opal-cinematic-atmosphere" data-leaving={leaving || undefined} aria-hidden="true"><div className="opal-aurora aurora-one"/><div className="opal-aurora aurora-two"/><div className="opal-aurora aurora-three"/><div className="opal-welcome-ribbon welcome-ribbon-near"/><div className="opal-welcome-ribbon welcome-ribbon-far"/><div className="opal-atmosphere-grain"/></div>;
}
