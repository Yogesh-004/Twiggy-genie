export interface FoodVisual {
  src: string;
  alt: string;
  isRepresentative: boolean;
}

const ASSETS = {
  heroFeast: {
    src: '/images/hero-feast.jpg',
    alt: 'Editorial spread of crispy masala dosa, paneer butter masala, saffron biryani, and chutneys',
    isRepresentative: false
  },
  dosa: {
    src: '/images/dish-dosa.jpg',
    alt: 'Crispy golden Mysore masala dosa served with sambar and coconut chutney',
    isRepresentative: true
  },
  paneer: {
    src: '/images/dish-paneer.jpg',
    alt: 'Paneer butter masala in a hammered copper bowl with warm garlic naan',
    isRepresentative: true
  },
  biryani: {
    src: '/images/dish-biryani.jpg',
    alt: 'Aromatic saffron vegetable dum biryani in a clay handi with cucumber raita',
    isRepresentative: true
  },
  idli: {
    src: '/images/dish-idli.jpg',
    alt: 'Soft steamed idli sambar and crisp medu vada served on a banana leaf',
    isRepresentative: true
  },
  chaat: {
    src: '/images/dish-chaat.jpg',
    alt: 'Crisp pani puri plated with spiced chickpeas, mint water, and tamarind chutney',
    isRepresentative: true
  },
  dessert: {
    src: '/images/dish-dessert.jpg',
    alt: 'Saffron rasmalai and warm gulab jamun topped with slivered pistachios',
    isRepresentative: true
  },
  thali: {
    src: '/images/dish-thali.jpg',
    alt: 'Contemporary South Indian vegetarian thali meal platter',
    isRepresentative: true
  }
} as const;

export const HERO_VISUAL = ASSETS.heroFeast;

export function getDishVisual(dishName: string, cuisine?: string): FoodVisual {
  const n = dishName.toLowerCase();
  const c = (cuisine ?? '').toLowerCase();

  if (/dosa|uttapam/.test(n)) return ASSETS.dosa;
  if (/idli|vada|upma/.test(n)) return ASSETS.idli;
  if (/biryani|pulao|rice/.test(n) || c.includes('biryani')) return ASSETS.biryani;
  if (/pani puri|bhel|dabeli|vada pav|pav bhaji|chaat|sprouts/.test(n) || c.includes('street food')) {
    return ASSETS.chaat;
  }
  if (/rasmalai|gulab|jamun|brownie|custard|chikki|kheer|sweet|dessert/.test(n) || c.includes('dessert')) {
    return ASSETS.dessert;
  }
  if (/paneer|dal|chole|rogan|butter|paratha|kadai/.test(n) || c.includes('north indian')) {
    return ASSETS.paneer;
  }
  if (/thali|sambar|lemon rice|khichdi|salad|quinoa/.test(n) || c.includes('south indian') || c.includes('healthy')) {
    return ASSETS.thali;
  }

  return {
    src: ASSETS.thali.src,
    alt: `Representative Indian meal preview for ${dishName}`,
    isRepresentative: true
  };
}

export function getCuisineVisual(cuisine: string): FoodVisual {
  const label = cuisine.trim() || 'restaurant';
  return getDishVisual(label, label);
}

export const SHOWCASE_CATEGORIES = [
  { key: 'South Indian', label: 'South Indian', subtitle: 'Crisp dosas, idlis & sambar', image: ASSETS.dosa },
  { key: 'North Indian', label: 'North Indian', subtitle: 'Rich curries & warm breads', image: ASSETS.paneer },
  { key: 'Biryani', label: 'Biryani', subtitle: 'Slow-cooked saffron handis', image: ASSETS.biryani },
  { key: 'Street Food', label: 'Street Food', subtitle: 'Tangy chaat & crispy bites', image: ASSETS.chaat },
  { key: 'Desserts', label: 'Desserts', subtitle: 'Mithai, rasmalai & more', image: ASSETS.dessert },
  { key: 'Healthy', label: 'Healthy', subtitle: 'Light bowls & wholesome thalis', image: ASSETS.thali }
] as const;

export const SHOWCASE_DISHES = [
  {
    name: 'Mysore Masala Dosa',
    cuisine: 'South Indian',
    tag: 'VEG',
    prompt: 'Order a spicy Mysore Masala Dosa under 350',
    image: ASSETS.dosa
  },
  {
    name: 'Paneer Butter Masala',
    cuisine: 'North Indian',
    tag: 'VEG',
    prompt: 'Find me Paneer Butter Masala from a top-rated restaurant',
    image: ASSETS.paneer
  },
  {
    name: 'Veg Dum Biryani',
    cuisine: 'Biryani',
    tag: 'VEG',
    prompt: 'Order a fragrant Veg Dum Biryani',
    image: ASSETS.biryani
  },
  {
    name: 'Idli Sambar',
    cuisine: 'South Indian',
    tag: 'JAIN OPTIONS',
    prompt: 'Get me a light South Indian idli sambar',
    image: ASSETS.idli
  },
  {
    name: 'Pani Puri',
    cuisine: 'Street Food',
    tag: 'STREET FAVORITE',
    prompt: 'I am craving street food chaat like pani puri',
    image: ASSETS.chaat
  },
  {
    name: 'Rasmalai & Gulab Jamun',
    cuisine: 'Desserts',
    tag: 'SWEET FINISH',
    prompt: 'A dessert under 200',
    image: ASSETS.dessert
  }
] as const;
