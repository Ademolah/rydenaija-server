INSERT INTO public.fuel_index_configs (city_code, fuel_type, price_per_unit, base_wear_tear_per_km)
VALUES
    ('LOS', 'PMS', 1050.00, 45.00),
    ('LOS', 'CNG', 280.00,  40.00),
    ('LOS', 'EV',  120.00,  35.00),
    ('ABV', 'PMS', 1120.00, 45.00),
    ('ABV', 'CNG', 300.00,  40.00),
    ('PHC', 'PMS', 1100.00, 45.00)
ON CONFLICT (city_code, fuel_type) DO NOTHING;