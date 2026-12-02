import {
  SLIDER_STATUSES,
  cleanReportedStatus,
  isSliderOpen,
  mapSliderStatus,
  sliderTransition,
} from './slider-status-map';
import { EXTERNAL_DELIVERY_STATUSES } from '../../external-deliveries/constants';

describe('Slider status mapping', () => {
  // Every status in Slider's partner API v1 docs ("Status values" plus the
  // webhook events). at_dropoff was missing and became 'pending'.
  const documented = [
    'searching_rider',
    'rider_assigned',
    'heading_to_pickup',
    'at_pickup',
    'picked_up',
    'in_transit',
    'at_dropoff',
    'delivered',
    'return_trip_started',
    'cancelled',
  ];

  it.each(documented)('maps the documented status %s to itself', (s) => {
    expect(mapSliderStatus(s)).toBe(s);
    expect((EXTERNAL_DELIVERY_STATUSES as readonly string[]).includes(s)).toBe(
      true,
    );
  });

  it('knows exactly the documented statuses', () => {
    expect([...SLIDER_STATUSES].sort()).toEqual([...documented].sort());
  });

  it('returns null for anything else (parked, never guessed as pending)', () => {
    expect(mapSliderStatus('rider_on_break')).toBeNull();
    expect(mapSliderStatus('DELIVERED')).toBeNull();
    expect(mapSliderStatus('')).toBeNull();
    expect(mapSliderStatus(7)).toBeNull();
    expect(mapSliderStatus(undefined)).toBeNull();
  });

  it('cleans a reported status for display and evidence', () => {
    expect(cleanReportedStatus('Rider On Break!')).toBe('rider_on_break');
    expect(cleanReportedStatus('x'.repeat(100))).toHaveLength(64);
    expect(cleanReportedStatus('  ')).toBeNull();
    expect(cleanReportedStatus({})).toBeNull();
  });

  it('open statuses are the ones before delivered / returned / cancelled', () => {
    expect(isSliderOpen('at_dropoff')).toBe(true);
    expect(isSliderOpen('delivered')).toBe(false);
    expect(isSliderOpen('return_trip_started')).toBe(false);
    expect(isSliderOpen('cancelled')).toBe(false);
  });

  describe('transitions', () => {
    it('moves forward', () => {
      expect(sliderTransition('searching_rider', 'rider_assigned').apply).toBe(
        true,
      );
      expect(sliderTransition('in_transit', 'at_dropoff').apply).toBe(true);
      expect(sliderTransition('at_dropoff', 'delivered').apply).toBe(true);
      expect(sliderTransition('picked_up', 'return_trip_started').apply).toBe(
        true,
      );
    });
    it('ignores a stale report (older status after a newer one)', () => {
      expect(sliderTransition('in_transit', 'picked_up')).toEqual({
        apply: false,
        reason: 'stale',
      });
      expect(sliderTransition('at_dropoff', 'rider_assigned')).toEqual({
        apply: false,
        reason: 'stale',
      });
    });
    it('allows a rider reassignment before pickup', () => {
      expect(sliderTransition('at_pickup', 'searching_rider').apply).toBe(true);
      expect(
        sliderTransition('heading_to_pickup', 'rider_assigned').apply,
      ).toBe(true);
    });
    it('never leaves delivered or cancelled', () => {
      expect(sliderTransition('delivered', 'cancelled')).toEqual({
        apply: false,
        reason: 'terminal',
      });
      expect(sliderTransition('cancelled', 'delivered')).toEqual({
        apply: false,
        reason: 'terminal',
      });
    });
    it('after a return trip only cancelled is accepted (never delivered)', () => {
      expect(sliderTransition('return_trip_started', 'delivered')).toEqual({
        apply: false,
        reason: 'after_return_trip',
      });
      expect(sliderTransition('return_trip_started', 'cancelled').apply).toBe(
        true,
      );
    });
    it('the same status is not a change', () => {
      expect(sliderTransition('in_transit', 'in_transit')).toEqual({
        apply: false,
        reason: 'same',
      });
    });
    it('a stored legacy value (pending from the old mapping) accepts anything', () => {
      expect(sliderTransition('pending', 'at_dropoff').apply).toBe(true);
    });
  });
});
