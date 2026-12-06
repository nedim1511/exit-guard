import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

export function CoinGeckoAttribution({ compact = false }: { compact?: boolean }) {
  return (
    <Pressable
      onPress={() => void Linking.openURL('https://www.coingecko.com')}
      style={[styles.container, compact && styles.compact]}
      accessibilityRole="link"
    >
      <View style={styles.dot} />
      <Text style={styles.text}>
        Market &amp; pool data provided by{' '}
        <Text style={styles.brand}>CoinGecko</Text>
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#111A2E',
    borderWidth: 1,
    borderColor: '#1E2D4A',
  },
  compact: {
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#8DC63F',
  },
  text: {
    color: '#9FB0CE',
    fontSize: 12,
  },
  brand: {
    color: '#A7E85A',
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
});
