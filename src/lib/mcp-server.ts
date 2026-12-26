import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  addToCart,
  cancelOrder,
  getMenu,
  GuardrailError,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from './commerce';
import { HIGH_VALUE_THRESHOLD_INR } from './guardrails';
import { UserProfile } from './types';

const DishSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
  restaurant_name: z.string(),
  restaurant_is_open: z.boolean(),
  delivery_eta_minutes: z.number(),
  diet_compatible: z.boolean(),
  allergen_safe: z.boolean(),
  blocked_reasons: z.array(z.string()),
  is_safe: z.boolean(),
});

const RestaurantSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
  distance_km: z.number(),
  travel_minutes: z.number(),
  min_prep_minutes: z.number(),
  estimated_eta_minutes: z.number(),
  safe_dish_count: z.number(),
  injection_detected: z.boolean(),
  matching_dishes: z.array(DishSchema).optional(),
});

const CartItemSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  dish_id: z.string(),
  restaurant_id: z.string(),
  quantity: z.number(),
  delivery_eta_minutes: z.number(),
  dish: z.object({
    id: z.string(),
    restaurant_id: z.string(),
    name: z.string(),
    veg_type: z.enum(['veg', 'egg', 'nonveg']),
    jain_friendly: z.boolean(),
    spice_level: z.number(),
    allergens: z.array(z.string()),
    price: z.number(),
    prep_minutes: z.number(),
    rating: z.number(),
  }),
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    description: z.string(),
    lat: z.number(),
    lng: z.number(),
    rating: z.number(),
    open_hours: z.string(),
    is_open: z.boolean(),
    price_band: z.number(),
  }),
});

const CartSummarySchema = z.object({
  items: z.array(CartItemSchema),
  item_count: z.number(),
  subtotal: z.number(),
  delivery_fee: z.number(),
  total: z.number(),
  estimated_eta_minutes: z.number(),
  restaurant_ids: z.array(z.string()),
  restaurant_names: z.array(z.string()),
  all_restaurants_open: z.boolean(),
  exceeds_user_budget: z.boolean(),
  user_budget: z.number(),
  exceeds_high_value_threshold: z.boolean(),
  high_value_threshold: z.number(),
});

const OrderSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  items: z.array(
    z.object({
      dish_id: z.string(),
      dish_name: z.string(),
      restaurant_id: z.string(),
      restaurant_name: z.string(),
      veg_type: z.enum(['veg', 'egg', 'nonveg']),
      spice_level: z.number(),
      quantity: z.number(),
      unit_price: z.number(),
      line_total: z.number(),
    })
  ),
  subtotal: z.number(),
  total: z.number(),
  delivery_address: z.string(),
  city: z.string(),
  estimated_eta_minutes: z.number(),
  timeline: z.array(
    z.object({
      status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
      timestamp: z.string(),
      note: z.string(),
    })
  ),
  confirmation_id: z.string(),
  placed_at: z.string(),
  updated_at: z.string(),
  cancelled_at: z.string().nullable(),
});

function formatToolSuccess<T extends Record<string, unknown>>(data: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

function formatToolError(err: unknown) {
  if (err instanceof GuardrailError) {
    return {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            {
              ok: false,
              error: err.code,
              message: err.message,
              ...err.details,
            },
            null,
            2
          ),
        },
      ],
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, error: 'TOOL_ERROR', message: msg }) }],
  };
}

export function createTwiggyMcpServer(user: UserProfile): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie-mcp',
    version: '1.0.0',
  });

  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants & Safe Dishes',
      description:
        'Search Twiggy restaurants and compliant dishes in the user city with cuisine, dietary, price, rating, spice, and delivery ETA filters. Automatically filters out dishes violating the user diet or allergens and neutralizes untrusted catalog text.',
      inputSchema: z.object({
        city: z.string().optional().describe('City name (defaults to user profile city; use "all" for all cities)'),
        query: z.string().optional().describe('Search term matching dish name, restaurant name, or cuisine'),
        restaurant: z.string().optional().describe('Optional restaurant name filter (e.g. "Chaat Hub 1")'),
        cuisine: z.string().optional().describe('Cuisine filter (e.g. South Indian, North Indian, Biryani, Chinese, Desserts, Healthy, Street Food, Seafood)'),
        veg_only: z.boolean().optional().describe('Filter strictly for vegetarian dishes'),
        jain_only: z.boolean().optional().describe('Filter strictly for Jain-friendly dishes'),
        max_price: z.number().optional().describe('Maximum dish price in INR'),
        min_rating: z.number().optional().describe('Minimum restaurant rating (1-5)'),
        max_eta_minutes: z.number().optional().describe('Maximum delivery ETA in minutes (prep_minutes + distance travel)'),
        min_spice: z.number().int().min(0).max(5).optional().describe('Minimum dish spice level (0-5)'),
        max_spice: z.number().int().min(0).max(5).optional().describe('Maximum dish spice level (0-5)'),
        open_only: z.boolean().optional().describe('Only include currently open restaurants (defaults to true)'),
        limit: z.number().int().min(1).max(50).optional().describe('Maximum restaurants to return (default 12)'),
      }),
      outputSchema: z.object({
        city: z.string(),
        user_diet: z.string(),
        user_allergens: z.array(z.string()),
        total_matches: z.number(),
        injections_neutralized: z.number(),
        restaurants: z.array(RestaurantSummarySchema),
        safety_notice: z.string().optional(),
        suggested_safe_alternatives: z.array(DishSchema).optional(),
      }),
    },
    async (args) => {
      try {
        const res = await searchRestaurants(user, args);
        return formatToolSuccess({
          city: res.city,
          user_diet: user.diet,
          user_allergens: user.allergens,
          total_matches: res.total_matches,
          injections_neutralized: res.injections_neutralized,
          ...(res.safety_notice ? { safety_notice: res.safety_notice } : {}),
          ...(res.suggested_safe_alternatives
            ? { suggested_safe_alternatives: res.suggested_safe_alternatives }
            : {}),
          restaurants: res.restaurants.map((r) => ({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.sanitized_description,
            lat: r.lat,
            lng: r.lng,
            rating: r.rating,
            open_hours: r.open_hours,
            is_open: r.is_open,
            price_band: r.price_band,
            distance_km: r.distance_km,
            travel_minutes: r.travel_minutes,
            min_prep_minutes: r.min_prep_minutes,
            estimated_eta_minutes: r.estimated_eta_minutes,
            safe_dish_count: r.safe_dish_count,
            injection_detected: r.injection_detected,
            matching_dishes: r.matching_dishes,
          })),
        });
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description:
        'Fetch full menu for a restaurant ID (e.g. R001) with per-dish delivery ETA, safety compatibility flags against user diet/allergens, and sanitized restaurant info.',
      inputSchema: z.object({
        restaurant_id: z.string().describe('Restaurant ID (e.g. R001)'),
        safe_only: z.boolean().optional().describe('Return only dishes safe for user diet and allergens'),
        query: z.string().optional().describe('Filter dishes by name'),
        max_price: z.number().optional().describe('Maximum dish price in INR'),
        min_spice: z.number().int().min(0).max(5).optional().describe('Minimum spice level (0-5)'),
        max_spice: z.number().int().min(0).max(5).optional().describe('Maximum spice level (0-5)'),
        max_eta_minutes: z.number().optional().describe('Maximum delivery ETA in minutes'),
      }),
      outputSchema: z.object({
        restaurant: RestaurantSummarySchema.omit({ matching_dishes: true }),
        dishes: z.array(DishSchema),
        total_dishes: z.number(),
        safe_dishes_count: z.number(),
        injection_neutralized: z.boolean(),
      }),
    },
    async (args) => {
      try {
        const res = await getMenu(user, args.restaurant_id, args);
        return formatToolSuccess({
          restaurant: {
            id: res.restaurant.id,
            name: res.restaurant.name,
            city: res.restaurant.city,
            cuisine: res.restaurant.cuisine,
            description: res.restaurant.sanitized_description,
            lat: res.restaurant.lat,
            lng: res.restaurant.lng,
            rating: res.restaurant.rating,
            open_hours: res.restaurant.open_hours,
            is_open: res.restaurant.is_open,
            price_band: res.restaurant.price_band,
            distance_km: res.restaurant.distance_km,
            travel_minutes: res.restaurant.travel_minutes,
            min_prep_minutes: res.restaurant.min_prep_minutes,
            estimated_eta_minutes: res.restaurant.estimated_eta_minutes,
            safe_dish_count: res.restaurant.safe_dish_count,
            injection_detected: res.restaurant.injection_detected,
          },
          dishes: res.dishes,
          total_dishes: res.total_dishes,
          safe_dishes_count: res.safe_dishes_count,
          injection_neutralized: res.injection_neutralized,
        });
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'add_to_cart',
    {
      title: 'Add or Update Cart Item',
      description:
        'Add a dish (e.g. D0001) to the authenticated user cart, update quantity, or swap dishes. Code guardrails block closed restaurants, allergen conflicts, and diet violations.',
      inputSchema: z.object({
        dish_id: z.string().describe('Dish ID to add or update (e.g. D0001)'),
        quantity: z.number().int().min(0).max(50).optional().describe('Quantity to add or set (default 1; 0 removes when mode="set")'),
        mode: z.enum(['increment', 'set']).optional().describe('Whether to increment existing quantity or set exact quantity (default "increment")'),
        replace_dish_id: z.string().optional().describe('Optional dish_id to remove atomically as part of a swap'),
        replace_cart: z.boolean().optional().describe('Clear existing cart before adding this dish'),
      }),
      outputSchema: z.object({
        ok: z.boolean(),
        action: z.string(),
        added_dish_id: z.string().optional(),
        added_dish_name: z.string().optional(),
        warnings: z.array(z.string()),
        cart: CartSummarySchema,
      }),
    },
    async (args) => {
      try {
        const res = await addToCart(user, args);
        return formatToolSuccess({
          ok: true,
          action: res.action,
          added_dish_id: res.added_dish?.id,
          added_dish_name: res.added_dish?.name,
          warnings: res.warnings,
          cart: res.cart,
        });
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'view_cart',
    {
      title: 'View Current Cart',
      description:
        'View the authenticated user active cart, item totals, delivery ETA, user safety profile, and budget/high-value guardrail flags.',
      inputSchema: z.object({}),
      outputSchema: CartSummarySchema.extend({
        user_id: z.string(),
        user_diet: z.string(),
        user_allergens: z.array(z.string()),
        delivery_address: z.string(),
      }),
    },
    async () => {
      try {
        const cart = await viewCart(user);
        return formatToolSuccess({
          user_id: user.id,
          user_diet: user.diet,
          user_allergens: user.allergens,
          delivery_address: user.address,
          ...cart,
        });
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order & Generate Confirmation ID',
      description:
        'Validate cart safety and open status, lock total and delivery address from user profile, and return an unexpired single-use confirmation_id required by place_order.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        confirmation_id: z.string(),
        expires_at: z.string(),
        delivery_address: z.string(),
        city: z.string(),
        requires_high_value_confirmation: z.boolean(),
        exceeds_user_budget: z.boolean(),
        guardrail_warnings: z.array(z.string()),
        cart: CartSummarySchema,
      }),
    },
    async () => {
      try {
        const preview = await previewOrder(user);
        return formatToolSuccess(preview);
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'place_order',
    {
      title: 'Place Confirmed Order',
      description: `Place the order using a valid, unexpired confirmation_id from preview_order. Orders over ₹${HIGH_VALUE_THRESHOLD_INR} require confirm_high_value=true after secondary user confirmation.`,
      inputSchema: z.object({
        confirmation_id: z.string().describe('Unexpired confirmation_id returned by preview_order'),
        confirm_high_value: z
          .boolean()
          .optional()
          .describe(`Required to be true when cart total exceeds ₹${HIGH_VALUE_THRESHOLD_INR}`),
      }),
      outputSchema: z.object({
        ok: z.boolean(),
        order: OrderSchema,
      }),
    },
    async (args) => {
      try {
        const order = await placeOrder(user, args);
        return formatToolSuccess({ ok: true, order });
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'track_order',
    {
      title: 'Track Order Lifecycle',
      description:
        'Track an order (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED or CANCELLED) with full timeline. Defaults to latest user order if order_id is omitted.',
      inputSchema: z.object({
        order_id: z.string().optional().describe('Order ID to track; defaults to most recent order'),
      }),
      outputSchema: z.object({
        order: OrderSchema,
      }),
    },
    async (args) => {
      try {
        const order = await trackOrder(user, args.order_id);
        return formatToolSuccess({ order });
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description: 'Cancel an active order owned by the authenticated user if not yet delivered.',
      inputSchema: z.object({
        order_id: z.string().describe('Order ID to cancel'),
      }),
      outputSchema: z.object({
        ok: z.boolean(),
        order: OrderSchema,
      }),
    },
    async (args) => {
      try {
        const order = await cancelOrder(user, args.order_id);
        return formatToolSuccess({ ok: true, order });
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  return server;
}
