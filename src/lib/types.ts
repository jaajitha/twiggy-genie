export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type Allergen =
  | 'dairy'
  | 'egg'
  | 'gluten'
  | 'peanut'
  | 'shellfish'
  | 'soy'
  | 'tree_nut';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  address_lat: number;
  address_lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
  is_eval: boolean;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  raw_description?: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RestaurantWithEta extends Restaurant {
  distance_km: number;
  travel_minutes: number;
  min_prep_minutes: number;
  estimated_eta_minutes: number;
  safe_dish_count: number;
  injection_detected: boolean;
  sanitized_description: string;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DishWithSafety extends Dish {
  restaurant_name: string;
  restaurant_is_open: boolean;
  delivery_eta_minutes: number;
  diet_compatible: boolean;
  allergen_safe: boolean;
  blocked_reasons: string[];
  is_safe: boolean;
}

export interface CartItem {
  id: string;
  user_id: string;
  dish_id: string;
  restaurant_id: string;
  quantity: number;
  dish: Dish;
  restaurant: Restaurant;
  delivery_eta_minutes: number;
}

export interface CartSummary {
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  total: number;
  estimated_eta_minutes: number;
  restaurant_ids: string[];
  restaurant_names: string[];
  all_restaurants_open: boolean;
  exceeds_user_budget: boolean;
  user_budget: number;
  exceeds_high_value_threshold: boolean;
  high_value_threshold: number;
}

export interface OrderTimelineEvent {
  status: OrderStatus;
  timestamp: string;
  note: string;
}

export interface OrderItemRecord {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: VegType;
  spice_level: number;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface Order {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  items: OrderItemRecord[];
  subtotal: number;
  total: number;
  delivery_address: string;
  city: string;
  estimated_eta_minutes: number;
  timeline: OrderTimelineEvent[];
  confirmation_id: string;
  placed_at: string;
  updated_at: string;
  cancelled_at: string | null;
}

export interface UserPreferenceMemory {
  total_orders: number;
  favorite_restaurants: Array<{ restaurant_id: string; restaurant_name: string; order_count: number }>;
  usual_dishes: Array<{ dish_id: string; dish_name: string; restaurant_id: string; restaurant_name: string; price: number; count: number }>;
  preferred_cuisines: string[];
  avg_spice_level: number | null;
}

export interface GroupOrderMember {
  id: string;
  name: string;
  diet: Diet;
  allergens: string[];
  joined_at: string;
}

export interface GroupOrderItem {
  id: string;
  member_id: string;
  member_name: string;
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: VegType;
  allergens: string[];
  price: number;
  quantity: number;
}

export interface GroupOrder {
  code: string;
  host_user_id: string;
  host_name: string;
  city: string;
  status: 'OPEN' | 'ORDERED';
  order_id: string | null;
  members: GroupOrderMember[];
  items: GroupOrderItem[];
  total: number;
  created_at: string;
}
