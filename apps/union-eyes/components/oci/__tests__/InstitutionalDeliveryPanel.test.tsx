/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { InstitutionalDeliveryPanel } from '../InstitutionalDeliveryPanel';
import type { DeliveryView } from '../../../lib/workbook/institutionalDeliveryView';
afterEach(cleanup);
const base:DeliveryView={status:'reported',audience:'sponsor',artifacts:[
  {kind:'recognition_statement',phase:'recognition',reading:'draft',hasReferenceGaps:false},
  {kind:'governance_continuity_plan',phase:'stabilization',reading:'recorded_adoption_with_reference_gaps',hasReferenceGaps:true},
  {kind:'closure_minute',phase:'stabilization',reading:'not_supplied',hasReferenceGaps:false},
],accessAuthorized:false,decisionAuthorized:false,publicationAuthorized:false};
describe('OCI bilingual delivery panel',()=>{
  it('renders semantic headings, artifact states and the explicit non-authority notice in English',()=>{
    render(<InstitutionalDeliveryPanel locale="en-CA" view={base}/>);
    expect(screen.getByRole('heading',{name:'Executive sponsor',level:2})).toBeTruthy();
    expect(screen.getByRole('heading',{name:'Recognition',level:3})).toBeTruthy();
    expect(screen.getByText('Draft — not adopted')).toBeTruthy();
    expect(screen.getByText('Recorded adoption — references incomplete')).toBeTruthy();
    expect(screen.getByText('Not supplied')).toBeTruthy();
    expect(screen.getByText(/does not establish access or decision authority/i)).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });
  it('renders French role, phases, artifacts and states without English fallback',()=>{
    const {container}=render(<InstitutionalDeliveryPanel locale="fr-CA" view={base}/>);
    expect(container.querySelector('section')?.getAttribute('lang')).toBe('fr-CA');
    expect(screen.getByRole('heading',{name:'Cadre dirigeant responsable',level:2})).toBeTruthy();
    expect(screen.getByText('Énoncé de reconnaissance')).toBeTruthy();
    expect(screen.getByText('Projet — non adopté')).toBeTruthy();
    expect(screen.getByText('Adoption consignée — références incomplètes')).toBeTruthy();
    expect(screen.queryByText('Not supplied')).toBeNull();
  });
  it('does not claim completed closure or show commands when there is no permitted material',()=>{
    render(<InstitutionalDeliveryPanel locale="en-CA" view={{...base,artifacts:[]}}/>);
    expect(screen.getByText('No material in this view.')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
  it('renders a generic unavailable message with no internal diagnostic',()=>{
    render(<InstitutionalDeliveryPanel locale="fr-CA" view={{status:'unavailable',accessAuthorized:false,decisionAuthorized:false,publicationAuthorized:false}}/>);
    expect(screen.getByText('Cette vue n’est pas disponible.')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});
