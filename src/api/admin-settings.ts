import { fetchJSON } from './client';

export type RestaurantSettingsDto = {
  id: string;
  restaurantId: string;
  serviceFeeType: 'PERCENT' | 'FIXED';
  serviceFeeValue: string | number;
  isServiceFeeEnabled: boolean;
};

export type PromotionDto = {
  id: string;
  name: string;
  code?: string | null;
  discountType: 'PERCENT' | 'FIXED';
  discountValue: string | number;
  minOrderAmount: string | number;
  isActive: boolean;
};

export async function getAdminSettings() {
  return fetchJSON<RestaurantSettingsDto>('/api/admin/settings');
}

export async function updateAdminSettings(input: Partial<RestaurantSettingsDto>) {
  return fetchJSON<RestaurantSettingsDto>('/api/admin/settings', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function getAdminPromotions() {
  return fetchJSON<PromotionDto[]>('/api/admin/promotions');
}

export async function createAdminPromotion(input: Partial<PromotionDto> & { name: string; discountValue: number }) {
  return fetchJSON<PromotionDto>('/api/admin/promotions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateAdminPromotion(id: string, input: Partial<PromotionDto>) {
  return fetchJSON<PromotionDto>(`/api/admin/promotions/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}
