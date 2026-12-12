import React, { useState } from 'react';
import { authAPI, API_BASE_URL } from '../lib/api';

export const RegistrationTest = () => {
  const [result, setResult] = useState('');
  const [loading, setLoading] = useState(false);

  const testAPI = async () => {
    setLoading(true);
    setResult('Testing...');

    try {
      const healthResponse = await fetch(`${API_BASE_URL}/health`);
      const healthData = await healthResponse.json();
      setResult((prev) => prev + '\nHealth check: ' + JSON.stringify(healthData));

      const authTestResponse = await authAPI.test();
      setResult((prev) => prev + '\nAuth test: ' + JSON.stringify(authTestResponse.data));

      const testData = {
        firstName: 'Test',
        lastName: 'User',
        phone: '9876543210',
        password: 'password123',
        role: 'patient',
        village: 'nabha',
        age: 25,
        gender: 'male',
      };

      const regResponse = await authAPI.register(testData);
      setResult((prev) => prev + '\nRegistration: ' + JSON.stringify(regResponse.data));
    } catch (error) {
      setResult((prev) => prev + '\nError: ' + (error.response?.data?.message || error.message));
      console.error('Test error:', error);
    }

    setLoading(false);
  };

  return (
    <div className="p-4 border rounded">
      <h3 className="font-bold mb-2">Registration API Test</h3>
      <button
        onClick={testAPI}
        disabled={loading}
        className="bg-blue-500 text-white px-4 py-2 rounded disabled:opacity-50"
      >
        {loading ? 'Testing...' : 'Test Registration API'}
      </button>
      <pre className="mt-4 p-2 bg-gray-100 rounded text-sm whitespace-pre-wrap">{result}</pre>
    </div>
  );
};
