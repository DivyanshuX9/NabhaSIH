import React, { createContext, useContext, useState } from 'react';

const CartContext = createContext();

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
};

export const resolveUnitPrice = (item) => {
  if (!item) return 0;
  if (typeof item.unitPrice === 'number' && Number.isFinite(item.unitPrice)) {
    return item.unitPrice;
  }
  if (typeof item.unit_price === 'number' && Number.isFinite(item.unit_price)) {
    return item.unit_price;
  }
  if (typeof item.price === 'string') {
    const parsed = parseFloat(item.price.replace(/[^0-9.]/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof item.price === 'number' && Number.isFinite(item.price)) {
    return item.price;
  }
  return 0;
};

export const CartProvider = ({ children }) => {
  const [cartItems, setCartItems] = useState([]);
  const [isCartOpen, setIsCartOpen] = useState(false);

  const addToCart = (medicine, qtyToAdd = 1) => {
    if (!medicine || (!medicine.name && !medicine.medicineName)) {
      console.error('Invalid medicine object:', medicine);
      return;
    }

    const safeQty = Number.isFinite(Number(qtyToAdd)) && Number(qtyToAdd) > 0 ? Number(qtyToAdd) : 1;

    setCartItems((prev) => {
      const itemName = medicine.name || medicine.medicineName;
      const existing = prev.find((item) => (item.name || item.medicineName) === itemName);
      if (existing) {
        return prev.map((item) =>
          (item.name || item.medicineName) === itemName
            ? { ...item, quantity: (item.quantity || 1) + safeQty }
            : item
        );
      }
      const safePrice = resolveUnitPrice(medicine);
      return [
        ...prev,
        {
          ...medicine,
          unitPrice: safePrice,
          price: medicine.price || `₹${safePrice.toFixed(2)}`,
          quantity: safeQty,
        },
      ];
    });
  };

  const removeFromCart = (medicineName) => {
    setCartItems((prev) => prev.filter((item) => (item.name || item.medicineName) !== medicineName));
  };

  const updateQuantity = (medicineName, quantity) => {
    if (quantity <= 0) {
      removeFromCart(medicineName);
      return;
    }
    setCartItems((prev) =>
      prev.map((item) =>
        (item.name || item.medicineName) === medicineName ? { ...item, quantity } : item
      )
    );
  };

  const clearCart = () => {
    setCartItems([]);
  };

  const getCartTotal = () => {
    return cartItems.reduce((total, item) => {
      const price = resolveUnitPrice(item);
      const qty = Number.isFinite(Number(item?.quantity)) ? Number(item.quantity) : 1;
      return total + (Number.isFinite(price) ? price : 0) * qty;
    }, 0);
  };

  const getCartCount = () => {
    return cartItems.reduce((count, item) => count + (item.quantity || 1), 0);
  };

  return (
    <CartContext.Provider
      value={{
        cartItems,
        addToCart,
        removeFromCart,
        updateQuantity,
        clearCart,
        getCartTotal,
        getCartCount,
        isCartOpen,
        setIsCartOpen,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};
